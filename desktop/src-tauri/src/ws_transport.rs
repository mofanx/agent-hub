/**
 * Tauri 原生 WebSocket transport：浏览器 WebSocket 无法自定义 HTTP 头，
 * gateway 模式需要 X-Public-Token Header，故由 Rust 侧 tokio-tungstenite 发起连接，
 * 消息经 Tauri 事件双向桥接给前端 HubClient（重连/心跳/投递逻辑仍由前端复用）。
 *
 * token 全程走 Header，不进 URL/日志。
 */
use std::collections::HashMap;
use std::sync::Mutex;

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    connect_async_tls_with_config, tungstenite::client::IntoClientRequest,
    tungstenite::handshake::client::Request, tungstenite::Message, MaybeTlsStream, WebSocketStream,
};

type WsStream = WebSocketStream<MaybeTlsStream<TcpStream>>;

const WS_SEND_QUEUE_CAP: usize = 1024;

#[derive(Clone, Serialize)]
struct WsEvent {
    #[serde(rename = "connId")]
    conn_id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

pub struct WsState {
    conns: Mutex<HashMap<u64, WsHandle>>,
}

struct WsHandle {
    tx: tokio::sync::mpsc::Sender<String>,
}

impl Default for WsState {
    fn default() -> Self {
        Self { conns: Mutex::new(HashMap::new()) }
    }
}

fn emit(app: &AppHandle, event: &str, e: WsEvent) {
    let _ = app.emit(event, e);
}

fn build_request(url: &str, headers: &HashMap<String, String>) -> Result<Request, String> {
    let mut req = url.into_client_request().map_err(|e| e.to_string())?;
    for (k, v) in headers {
        let name = tokio_tungstenite::tungstenite::http::header::HeaderName::from_bytes(k.as_bytes())
            .map_err(|e| e.to_string())?;
        let value = tokio_tungstenite::tungstenite::http::header::HeaderValue::from_str(v)
            .map_err(|e| e.to_string())?;
        req.headers_mut().insert(name, value);
    }
    Ok(req)
}

#[tauri::command]
pub async fn ws_connect(
    app: AppHandle,
    state: tauri::State<'_, WsState>,
    conn_id: u64,
    url: String,
    headers: HashMap<String, String>,
) -> Result<(), String> {
    let req = build_request(&url, &headers)?;
    let (stream, _resp) = connect_async_tls_with_config(req, None, false, None)
        .await
        .map_err(|e| e.to_string())?;
    let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(WS_SEND_QUEUE_CAP);
    {
        let mut conns = state.conns.lock().map_err(|e| e.to_string())?;
        if conns.contains_key(&conn_id) {
            return Err("duplicate connId".into());
        }
        conns.insert(conn_id, WsHandle { tx });
    }

    // connId 由前端预分配并先行注册事件路由，握手成功后事件不会早于前端注册丢失
    tauri::async_runtime::spawn(async move {
        emit(&app, "ws://open", WsEvent { conn_id, data: None, code: None, reason: None });
        run_loop(app, conn_id, stream, &mut rx).await;
    });
    Ok(())
}

async fn run_loop(
    app: AppHandle,
    conn_id: u64,
    stream: WsStream,
    rx: &mut tokio::sync::mpsc::Receiver<String>,
) {
    let (mut sink, mut source) = stream.split();
    // 活性检测：25s 发协议级 Ping；上轮 Pong 未回（TCP 半开/NAT 静默掐断）→ 主动断开触发前端重连，
    // 比等内核 tcp_retries2(15-30min) 快。与 gateway agent 侧 remoteAlive 判据同构。
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(25));
    tick.tick().await;
    let mut alive = true;
    let mut close_sent = false;
    loop {
        tokio::select! {
            _ = tick.tick() => {
                if !alive {
                    emit(&app, "ws://error", WsEvent {
                        conn_id, data: Some("heartbeat pong timeout".into()), code: None, reason: None,
                    });
                    break;
                }
                alive = false;
                if let Err(e) = sink.send(Message::Ping(Vec::new().into())).await {
                    emit(&app, "ws://error", WsEvent {
                        conn_id, data: Some(e.to_string()), code: None, reason: None,
                    });
                    break;
                }
            },
            out = rx.recv() => match out {
                Some(text) => {
                    if let Err(e) = sink.send(Message::Text(text.into())).await {
                        emit(&app, "ws://error", WsEvent {
                            conn_id, data: Some(e.to_string()), code: None, reason: None,
                        });
                        break;
                    }
                }
                None => break,
            },
            incoming = source.next() => match incoming {
                Some(Ok(Message::Pong(_))) => alive = true,
                Some(Ok(Message::Text(t))) => emit(&app, "ws://message", WsEvent {
                    conn_id, data: Some(t.to_string()), code: None, reason: None,
                }),
                Some(Ok(Message::Close(frame))) => {
                    let (code, reason) = frame.map(|f| (Some(u16::from(f.code)), Some(f.reason.to_string())))
                        .unwrap_or((None, None));
                    emit(&app, "ws://close", WsEvent { conn_id, data: None, code, reason });
                    close_sent = true;
                    break;
                }
                Some(Ok(_)) => {}
                Some(Err(e)) => {
                    emit(&app, "ws://error", WsEvent {
                        conn_id, data: Some(e.to_string()), code: None, reason: None,
                    });
                    break;
                }
                None => break,
            },
        }
    }
    // 任何非 Close 帧退出路径都补发 close（1006），确保前端能重连/触发 failover
    if !close_sent {
        emit(&app, "ws://close", WsEvent { conn_id, data: None, code: Some(1006), reason: None });
    }
    if let Some(st) = app.try_state::<WsState>() {
        if let Ok(mut conns) = st.inner().conns.lock() { conns.remove(&conn_id); }
    }
}

#[tauri::command]
pub fn ws_send(state: tauri::State<'_, WsState>, conn_id: u64, data: String) -> Result<(), String> {
    let conns = state.conns.lock().map_err(|e| e.to_string())?;
    let h = conns.get(&conn_id).ok_or("unknown connId")?;
    h.tx.try_send(data).map_err(|e| match e {
        tokio::sync::mpsc::error::TrySendError::Full(_) => "ws send queue full".to_string(),
        tokio::sync::mpsc::error::TrySendError::Closed(_) => "ws closed".to_string(),
    })
}

#[tauri::command]
pub fn ws_close(state: tauri::State<'_, WsState>, conn_id: u64) -> Result<(), String> {
    let mut conns = state.conns.lock().map_err(|e| e.to_string())?;
    conns.remove(&conn_id);
    Ok(())
}
