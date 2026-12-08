import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useHubStore } from "../../hub/store";
import { stringsFor } from "../../hub/strings";
import {
  ExportCancelledError,
  exportHistoryFileName,
  exportHistoryJsonl,
  type HistoryExportScope,
} from "../../hub/history-export";
import { useEscapeClose } from "./useEscapeClose";

export function HistoryExportDialog({
  scope,
  targetId,
  targetName,
  saveText,
  onClose,
}: {
  scope: HistoryExportScope;
  targetId: string;
  targetName: string;
  saveText: (name: string, text: string) => void;
  onClose: () => void;
}) {
  const client = useHubStore((s) => s.client);
  const S = stringsFor(useHubStore((s) => s.lang));
  const [includeThought, setIncludeThought] = useState(true);
  const [includeTool, setIncludeTool] = useState(true);
  const [includeProcess, setIncludeProcess] = useState(true);
  const [includeSystem, setIncludeSystem] = useState(true);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [exportedCount, setExportedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const runningRef = useRef(false);

  useEffect(() => () => {
    cancelRef.current = true;
  }, []);

  const requestClose = () => {
    if (running) {
      cancelRef.current = true;
      setCancelling(true);
      return;
    }
    onClose();
  };
  useEscapeClose(requestClose);

  const startExport = async () => {
    if (runningRef.current) return;
    if (!client) {
      setError(S.notConnected);
      return;
    }
    runningRef.current = true;
    cancelRef.current = false;
    setExportedCount(0);
    setError(null);
    setRunning(true);
    setCancelling(false);
    let close = false;
    try {
      const text = await exportHistoryJsonl({
        client,
        scope,
        targetId,
        options: { includeThought, includeTool, includeProcess, includeSystem },
        shouldCancel: () => cancelRef.current,
        onProgress: setExportedCount,
      });
      saveText(exportHistoryFileName(scope, targetName), text);
      close = true;
    } catch (err) {
      if (err instanceof ExportCancelledError) close = true;
      else setError(err instanceof Error ? err.message : String(err));
    }
    runningRef.current = false;
    setRunning(false);
    setCancelling(false);
    if (close) onClose();
  };

  return (
    <div className="dialog-backdrop" onClick={requestClose}>
      <div
        className="dialog export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={S.exportTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="export-dialog-head">
          <h3>{S.exportTitle}</h3>
          <button className="icon-btn" type="button" onClick={requestClose} title={S.close} aria-label={S.close}>
            <X size={15} />
          </button>
        </div>
        <div className="export-target">
          <span>{scope === "room" ? S.exportScopeRoom : S.exportScopeSession}</span>
          <strong title={targetName}>{targetName}</strong>
        </div>
        <p className="export-note">{S.exportJsonlHint}</p>
        <p className="export-note">{S.exportAttachmentNote}</p>
        <fieldset className="export-options" disabled={running}>
          <legend>{S.exportIncludeLegend}</legend>
          <label className="export-option">
            <input type="checkbox" checked={includeThought} onChange={(e) => setIncludeThought(e.currentTarget.checked)} />
            <span>{S.exportIncludeThought}</span>
          </label>
          <label className="export-option">
            <input type="checkbox" checked={includeTool} onChange={(e) => setIncludeTool(e.currentTarget.checked)} />
            <span>{S.exportIncludeTool}</span>
          </label>
          <label className="export-option">
            <input type="checkbox" checked={includeProcess} onChange={(e) => setIncludeProcess(e.currentTarget.checked)} />
            <span>{S.exportIncludeProcess}</span>
          </label>
          <label className="export-option">
            <input type="checkbox" checked={includeSystem} onChange={(e) => setIncludeSystem(e.currentTarget.checked)} />
            <span>{S.exportIncludeSystem}</span>
          </label>
        </fieldset>
        {(running || exportedCount > 0) && (
          <div className="export-progress" role="status">
            {S.exportProgressFmt.replace("%d", String(exportedCount))}
          </div>
        )}
        {error && <div className="export-error" role="alert">{S.exportFailedFmt.replace("%s", error)}</div>}
        <div className="form-actions">
          <button type="button" onClick={requestClose} disabled={cancelling}>
            {running ? S.cancelLabel : S.close}
          </button>
          <button type="button" onClick={() => void startExport()} disabled={running || !client}>
            {running ? (cancelling ? S.exportCancelling : S.exportingLabel) : S.exportStart}
          </button>
        </div>
      </div>
    </div>
  );
}
