import { useEffect, useRef, useState } from "react";
import { FileCode, FolderTree, Search, X } from "lucide-react";
import type { FileTreeRoot, FileTreeNode } from "../hub/types";
import { useHubStore } from "../hub/store";
import { stringsFor } from "../hub/strings";

interface FilePickerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (path: string) => void;
}

interface FileNode extends FileTreeRoot, FileTreeNode {
  children?: FileNode[];
  expanded?: boolean;
}

export function FilePicker({ open, onClose, onSelect }: FilePickerProps) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPath, setCurrentPath] = useState("");
  const [files, setFiles] = useState<FileNode[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  // 进入的根目录（root 的 path 是绝对 cwd，面包屑用其显示名替代首段）
  const [rootBase, setRootBase] = useState<{ name: string; path: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loadSeq = useRef(0);

  const isRoom = !!store.currentRoom;
  const contextId = store.currentRoom?.roomId ?? store.currentSession?.sessionId;

  // 加载文件列表
  const loadFiles = async (path: string) => {
    const client = store.client;
    if (!client || !contextId) return;

    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      let nodes: FileNode[] = [];
      if (path) {
        const method = isRoom ? "room.file.list" : "session.file.list";
        const params = isRoom ? { roomId: contextId, path } : { sessionId: contextId, path };
        const result = await client.call(method, params) as { nodes?: FileTreeNode[] };
        nodes = (result.nodes ?? []).map(n => ({ ...n, kind: n.kind ?? "file" } as FileNode));
      } else {
        const method = isRoom ? "room.file.roots" : "session.file.roots";
        const params = isRoom ? { roomId: contextId } : { sessionId: contextId };
        const result = await client.call(method, params) as { roots?: FileTreeRoot[] };
        nodes = (result.roots ?? []).map(n => ({ ...n, kind: "dir" } as FileNode));
      }
      if (seq !== loadSeq.current) return;
      setFiles(nodes);
      setSelectedIndex(0);
    } catch {
      if (seq === loadSeq.current) setFiles([]);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setCurrentPath("");
      setSearchQuery("");
      setRootBase(null);
      loadFiles("");
      setTimeout(() => searchRef.current?.focus(), 50);
    }
  }, [open]);

  useEffect(() => {
    loadFiles(currentPath);
  }, [currentPath]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [searchQuery]);

  // 过滤文件
  const filteredFiles = searchQuery
    ? files.filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : files;

  // 面包屑路径：root 内用根显示名开头，其后逐段累加绝对路径
  const breadcrumbs: { label: string; path: string }[] = [];
  if (currentPath) {
    const inRoot = rootBase && (currentPath === rootBase.path || currentPath.startsWith(rootBase.path + "/"));
    const baseLabel = inRoot ? rootBase.name : "";
    const basePath = inRoot ? rootBase.path : "";
    if (inRoot) breadcrumbs.push({ label: baseLabel, path: basePath });
    const rest = inRoot
      ? currentPath.slice(basePath.length).split("/").filter(Boolean)
      : currentPath.split("/").filter(Boolean);
    let acc = basePath;
    for (const seg of rest) {
      acc += "/" + seg;
      breadcrumbs.push({ label: seg, path: acc });
    }
  }

  // 键盘导航
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!filteredFiles.length) return;
      setSelectedIndex(i => (i + 1) % filteredFiles.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!filteredFiles.length) return;
      setSelectedIndex(i => (i - 1 + filteredFiles.length) % filteredFiles.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const selected = filteredFiles[selectedIndex];
      if (selected) handleSelect(selected);
    } else if (e.key === "Escape") {
      onClose();
    } else if (e.key === "Backspace" && !searchQuery) {
      e.preventDefault();
      if (currentPath) {
        const parentPath = currentPath.split("/").slice(0, -1).join("/") || "/";
        if (rootBase && parentPath !== rootBase.path && !parentPath.startsWith(rootBase.path + "/")) {
          setRootBase(null);
          setCurrentPath("");
        } else {
          setCurrentPath(parentPath);
        }
      }
    }
  };

  const handleSelect = (file: FileNode) => {
    const isDir = file.kind === "dir";
    if (isDir) {
      // root 与 node 的 path 均为绝对路径，直接以其导航——用显示名拼接会让 hub 解析失败
      if (!currentPath) setRootBase({ name: file.name, path: file.path });
      setCurrentPath(file.path);
      setSearchQuery("");
    } else {
      onSelect(file.path);
      onClose();
    }
  };

  const handleBreadcrumbClick = (path: string) => {
    if (!path) setRootBase(null);
    setCurrentPath(path);
    setSearchQuery("");
  };

  // 滚动到选中项
  useEffect(() => {
    const selectedEl = listRef.current?.children[selectedIndex] as HTMLElement;
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!open) return null;

  return (
    <div className="file-picker-backdrop" onClick={onClose}>
      <div className="file-picker" onClick={e => e.stopPropagation()} onKeyDown={onKeyDown} tabIndex={0}>
        <div className="file-picker-header">
          <div className="file-picker-title">{S.pickFileTitle}</div>
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="file-picker-search">
          <Search size={16} className="search-icon" />
          <input
            ref={searchRef}
            type="text"
            placeholder={S.searchFilesPlaceholder}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="file-picker-breadcrumbs">
          <button
            className={!currentPath ? "breadcrumb active" : "breadcrumb"}
            onClick={() => handleBreadcrumbClick("")}
          >
            {S.rootDirLabel}
          </button>
          {breadcrumbs.map((crumb, i) => (
            <button
              key={i}
              className={crumb.path === currentPath ? "breadcrumb active" : "breadcrumb"}
              onClick={() => handleBreadcrumbClick(crumb.path)}
            >
              {crumb.label}
            </button>
          ))}
        </div>

        <div className="file-picker-body" ref={listRef}>
          {loading ? (
            <div className="file-picker-loading">{S.loadingDots}</div>
          ) : filteredFiles.length === 0 ? (
            <div className="file-picker-empty">
              {searchQuery ? S.noMatchFiles : S.dirEmpty}
            </div>
          ) : (
            filteredFiles.map((file, i) => {
              const isDir = file.kind === "dir";
              return (
                <div
                  key={file.path}
                  className={`file-picker-item ${i === selectedIndex ? "selected" : ""}`}
                  onClick={() => handleSelect(file)}
                  onMouseEnter={() => setSelectedIndex(i)}
                >
                  <span className="file-icon">
                    {isDir ? <FolderTree size={16} /> : <FileCode size={16} />}
                  </span>
                  <span className="file-name">{file.name}</span>
                  {isDir && <span className="file-arrow">›</span>}
                </div>
              );
            })
          )}
        </div>

        <div className="file-picker-footer">
          <div className="shortcut-hint">
            <span>{S.hintSelect}</span>
            <span>{S.hintConfirm}</span>
            <span>{S.hintClose}</span>
            <span>{S.hintBack}</span>
          </div>
        </div>
      </div>
    </div>
  );
}