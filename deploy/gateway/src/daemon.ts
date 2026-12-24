import { writeFileSync, mkdirSync, rmSync, existsSync, chmodSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function getBinPath(): string {
  const current = fileURLToPath(import.meta.url);
  const isDist = current.includes('/dist/');
  const base = dirname(current);
  const binPath = isDist
    ? join(dirname(base), 'bin', 'hub-gateway.js')
    : join(base, '..', 'bin', 'hub-gateway.js');
  return resolve(binPath);
}

function getServiceDir(): string {
  const isRoot = process.getuid?.() === 0;
  return isRoot ? '/etc/systemd/system' : `${process.env.HOME}/.config/systemd/user`;
}

function getConfigDir(): string {
  const isRoot = process.getuid?.() === 0;
  return isRoot ? '/etc/hub-gateway' : `${process.env.HOME}/.config/hub-gateway`;
}

/** 稳定短 hash：把 --to 的网关地址映射到单元名后缀，同一 gateway 多次 install 幂等 */
export function gatewayKey(to: string): string {
  const raw = to.replace(/^wss?:\/\//, '').replace(/\/$/, '');
  return createHash('sha256').update(raw).digest('hex').slice(0, 10);
}

function getUserArgs(): string[] {
  const isRoot = process.getuid?.() === 0;
  return isRoot ? [] : ['--user'];
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: 'inherit' });
    proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
  });
}

function writeEnvFile(path: string, env: Record<string, string>) {
  const content = Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  writeFileSync(path, content + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

export async function installService(options: {
  mode: 'server' | 'up';
  hubId?: string;
  gatewayToken: string;
  adminToken?: string;
  hubToken?: string;
  port?: number;
  host?: string;
  to?: string;
  local?: string;
  publicToken?: string;
  maxClients?: number;
}) {
  const bin = getBinPath();
  if (!existsSync(bin)) {
    throw new Error(`bin not found: ${bin}`);
  }
  const serviceDir = getServiceDir();
  const configDir = getConfigDir();
  mkdirSync(serviceDir, { recursive: true });
  mkdirSync(configDir, { recursive: true });

  const unitName = options.mode === 'server'
    ? 'hub-gateway-server'
    : `hub-gateway-up-${options.hubId}-${gatewayKey(options.to ?? '')}`;
  const envPath = `${configDir}/${unitName}.env`;

  let execStart: string;
  if (options.mode === 'server') {
    writeEnvFile(envPath, {
      GATEWAY_TOKEN: options.gatewayToken,
      ADMIN_TOKEN: options.adminToken || options.gatewayToken,
      GATEWAY_PORT: String(options.port ?? 8788),
      GATEWAY_HOST: options.host ?? '127.0.0.1',
      MAX_CLIENTS: String(options.maxClients ?? 5),
    });
    execStart = `${bin} server`;
  } else {
    if (!options.hubId || !options.to || !options.hubToken) {
      throw new Error('install up requires hubId, --to, and --hub-token');
    }
    const env: Record<string, string> = {
      GATEWAY_TOKEN: options.gatewayToken,
      HUB_TOKEN: options.hubToken,
      GATEWAY_URL: options.to,
      HUB_ID: options.hubId,
      LOCAL_HUB_URL: options.local ?? 'ws://127.0.0.1:8787',
    };
    if (options.publicToken) env.PUBLIC_TOKEN = options.publicToken;
    writeEnvFile(envPath, env);
    execStart = `${bin} up`;
  }

  const unit = `[Unit]
Description=Agent Hub Gateway ${options.mode === 'server' ? 'Server' : `Agent ${options.hubId} via ${gatewayKey(options.to ?? '')}`}
After=network-online.target

[Service]
Type=simple
EnvironmentFile=${envPath}
ExecStart=${execStart}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;

  const unitPath = `${serviceDir}/${unitName}.service`;
  writeFileSync(unitPath, unit);
  console.log(`已生成 systemd service: ${unitPath}`);
  console.log(`已生成环境文件（权限 600）: ${envPath}`);

  const userArgs = getUserArgs();
  await run('systemctl', [...userArgs, 'daemon-reload']);
  await run('systemctl', [...userArgs, 'enable', '--now', unitName]);
}

export async function uninstallService(target: string) {
  const serviceDir = getServiceDir();
  const configDir = getConfigDir();
  const userArgs = getUserArgs();
  // down <hubId>：停掉该 hub 在所有 gateway 上的派生实例（单元名前缀匹配）
  const units = target === "server"
    ? ["hub-gateway-server"]
    : readdirSync(serviceDir)
        .filter((f) => f.startsWith(`hub-gateway-up-${target}-`) && f.endsWith(".service"))
        .map((f) => f.replace(/\.service$/, ""));
  if (units.length === 0) {
    console.log(`service not found: ${target}`);
    return;
  }
  for (const unitName of units) {
    const unitPath = `${serviceDir}/${unitName}.service`;
    const envPath = `${configDir}/${unitName}.env`;
    await run("systemctl", [...userArgs, "stop", unitName]);
    await run("systemctl", [...userArgs, "disable", unitName]);
    rmSync(unitPath);
    if (existsSync(envPath)) rmSync(envPath);
    console.log(`已移除 service: ${unitName}`);
  }
  await run("systemctl", [...userArgs, "daemon-reload"]);
}

export async function showStatus() {
  const userArgs = getUserArgs();
  await run('systemctl', [...userArgs, 'list-units', '--all', '--no-pager', '--no-legend', 'hub-gateway-*']);
}

export async function listHubs(gatewayUrl: string, adminToken: string) {
  const adminUrl =
    gatewayUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:') + '/admin/hubs';
  const res = await fetch(adminUrl, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (!res.ok) {
    throw new Error(`list failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
}

/** 集中式网关列表：每个 Hub 只维护一份，加新 gateway 只需往列表加一行，无需逐实例改配置 */
export type GatewayEntry = { to: string; gatewayToken?: string };

export function gatewaysPath(): string {
  return join(getConfigDir(), 'gateways.json');
}

export function readGateways(path = gatewaysPath()): GatewayEntry[] {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8')) as { gateways?: GatewayEntry[] };
    return (data.gateways ?? []).filter((g) => typeof g?.to === 'string' && g.to.trim());
  } catch {
    return [];
  }
}

/** up-all：按列表为每个 gateway 幂等派生一个 up 实例；返回派生单元名 */
export async function installAllUps(options: {
  hubId: string;
  hubToken: string;
  gatewayToken: string;
  publicToken?: string;
  local?: string;
}): Promise<string[]> {
  const gateways = readGateways();
  if (gateways.length === 0) throw new Error('gateways.json 为空或不存在');
  const units: string[] = [];
  for (const g of gateways) {
    await installService({
      mode: 'up',
      hubId: options.hubId,
      to: g.to,
      gatewayToken: g.gatewayToken || options.gatewayToken,
      hubToken: options.hubToken,
      publicToken: options.publicToken,
      local: options.local,
    });
    units.push(`hub-gateway-up-${options.hubId}-${gatewayKey(g.to)}`);
  }
  return units;
}
