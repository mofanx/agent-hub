import { useEffect, useMemo } from "react";
import { Cpu } from "lucide-react";
import { useHubStore } from "../hub/store";
import { stringsFor } from "../hub/strings";
import { recentModelsFor, resolveRecentModel } from "../hub/model-prefs";
import type { ModelInfo, SessionConfigOption } from "../hub/types";
import { SessionConfigControl } from "./SessionConfigControl";

export function ModelQuickBar() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const isRoom = !!store.currentRoom;
  const memberEntries = Object.entries(store.roomMemberModels);
  const targetSid = isRoom
    ? (store.selectedMemberSession && store.roomMemberModels[store.selectedMemberSession]
      ? store.selectedMemberSession
      : memberEntries[0]?.[0])
    : store.currentSession?.sessionId;
  const memberInfo = targetSid ? store.roomMemberModels[targetSid] : undefined;
  const backend = isRoom
    ? (memberInfo?.backendType ?? memberInfo?.backend ?? "devin")
    : (store.currentSession?.backendType ?? store.currentSession?.agent ?? "devin");

  useEffect(() => {
    if (isRoom) {
      if (memberEntries.length === 0) void store.refreshRoomMemberModels();
      else if (targetSid) void store.refreshModelListForMember(targetSid);
    } else if (targetSid) {
      void store.refreshModelList();
    }
  }, [isRoom, targetSid, memberEntries.length]);

  const quickModels = useMemo(() => {
    const rows: ModelInfo[] = [];
    for (const uid of recentModelsFor(store.modelRecents, backend)) {
      const model = resolveRecentModel(uid, store.modelList);
      if (!model || model.isCurrent || rows.some((it) => it.uid === model.uid)) continue;
      rows.push(model);
      if (rows.length >= 2) break;
    }
    return rows;
  }, [store.modelRecents, backend, store.modelList]);

  if (!store.currentSession && !store.currentRoom) return null;
  const displayModel = isRoom
    ? (memberInfo?.model || S.modelFallback)
    : (store.modelCurrent || S.modelFallback);
  const optionLabel = (opt: SessionConfigOption) =>
    opt.id === "mode" ? S.sessionOptionMode
      : opt.id === "thought_level" ? S.sessionOptionThinking
      : opt.id === "speed" ? S.sessionOptionSpeed
      : opt.name;
  const switchTo = (model: ModelInfo) => {
    if (isRoom && targetSid) void store.switchModelForMember(targetSid, model);
    else void store.switchModel(model);
  };

  return (
    <div className="model-quickbar">
      <button
        type="button"
        className="model-quick-current"
        onClick={() => void store.showModelPickerDialog()}
        title={S.switchModelTitle}
      >
        <Cpu size={13} />
        <span>{displayModel}</span>
      </button>
      {quickModels.length > 0 && (
        <span className="model-quick-recent" aria-label={S.modelRecentLabel}>
          <span className="model-quick-label">{S.modelRecentLabel}</span>
          {quickModels.map((model) => (
            <button
              type="button"
              key={model.uid}
              className="model-chip"
              title={model.uid}
              onClick={() => switchTo(model)}
            >
              {model.label || model.uid}
            </button>
          ))}
        </span>
      )}
      {isRoom && memberEntries.length > 1 && targetSid && (
        <select
          className="model-quick-select"
          value={targetSid}
          aria-label={S.memberModelsLabel}
          onChange={(e) => store.selectMemberForModel(e.currentTarget.value)}
        >
          {memberEntries.map(([sid, info]) => (
            <option key={sid} value={sid}>@{info.name}</option>
          ))}
        </select>
      )}
      {targetSid && store.sessionConfigOptions.map((opt) => (
        <label key={opt.id} className="model-quick-option">
          <span className="model-quick-label">{optionLabel(opt)}</span>
          <SessionConfigControl
            opt={opt}
            S={S}
            onChange={(value) => void store.setSessionConfigOption(targetSid, opt.id, value)}
          />
        </label>
      ))}
    </div>
  );
}
