import { useEffect, useState } from 'react'

export default function ErrorLogModal({ data, onClose, onOpenLogs, onRunAdminCommand }) {
  const [showRaw, setShowRaw] = useState(false)
  const [copiedIdx, setCopiedIdx] = useState(null)
  const [adminStatus, setAdminStatus] = useState({}) // { [idx]: { state: 'running'|'success'|'error', message?: string } }

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  if (!data) return null

  const { server, command, severity, issues, rawOutput } = data
  const isError = severity === 'error'
  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length

  const handleCopy = async (text, idx) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedIdx(idx)
      setTimeout(() => setCopiedIdx((prev) => (prev === idx ? null : prev)), 2000)
    } catch {
      // Fallback jika clipboard API tidak tersedia
    }
  }

  const handleRunAdmin = async (cmd, idx) => {
    setAdminStatus((prev) => ({
      ...prev,
      [idx]: { state: 'running', message: 'Menunggu konfirmasi UAC...' },
    }))
    try {
      const res = await onRunAdminCommand(server, cmd)
      setAdminStatus((prev) => ({
        ...prev,
        [idx]: {
          state: res.success ? 'success' : 'error',
          message: res.message,
        },
      }))
    } catch (err) {
      setAdminStatus((prev) => ({
        ...prev,
        [idx]: { state: 'error', message: err.message || 'Gagal menjalankan sebagai Admin.' },
      }))
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/65 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-[#161b27] border border-[#252d3d] rounded-2xl w-full max-w-[560px] shadow-2xl fade-up flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-start justify-between px-6 py-5 border-b border-[#1e2535] shrink-0">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                isError ? 'bg-red-500/15 text-red-400' : 'bg-yellow-500/15 text-yellow-400'
              }`}
            >
              {isError ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              )}
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-[#e2e8f0]">
                  {isError ? 'Script Error Terdeteksi' : 'Script Warning Terdeteksi'}
                </h2>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#1e2535] text-[#94a3b8]">
                  {command}
                </span>
              </div>
              <p className="text-xs text-[#64748b] mt-0.5">
                {server.name}
                {errorCount > 0 && ` • ${errorCount} error`}
                {warningCount > 0 && ` • ${warningCount} warning`}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close modal"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#475569] hover:text-[#e2e8f0] hover:bg-[#252d3d] transition-all shrink-0"
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <line x1="1" y1="1" x2="11" y2="11" />
              <line x1="11" y1="1" x2="1" y2="11" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-3 overflow-y-auto flex-1">
          {issues.map((issue, idx) => {
            const isIssueError = issue.severity === 'error'
            const status = adminStatus[idx]
            const isResolved = status?.state === 'success'

            return (
              <div
                key={idx}
                className={`rounded-xl border p-4 transition-all ${
                  isResolved
                    ? 'border-green-500/30 bg-green-500/5'
                    : isIssueError
                      ? 'border-red-500/25 bg-red-500/5'
                      : 'border-yellow-500/25 bg-yellow-500/5'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span
                    className={`text-xs font-semibold ${
                      isResolved
                        ? 'text-green-400'
                        : isIssueError
                          ? 'text-red-400'
                          : 'text-yellow-400'
                    }`}
                  >
                    {issue.title}
                  </span>
                  <span
                    className={`text-[10px] font-medium uppercase px-1.5 py-0.5 rounded shrink-0 ${
                      isResolved
                        ? 'bg-green-500/15 text-green-400'
                        : isIssueError
                          ? 'bg-red-500/15 text-red-400'
                          : 'bg-yellow-500/15 text-yellow-400'
                    }`}
                  >
                    {isResolved ? 'resolved' : issue.severity}
                  </span>
                </div>

                {issue.details?.length > 0 && (
                  <div className="space-y-1 text-xs text-[#cbd5e1] leading-relaxed select-text">
                    {issue.details.map((detail, dIdx) => (
                      <p key={dIdx} className="break-words">
                        {detail}
                      </p>
                    ))}
                  </div>
                )}

                {issue.command && (
                  <div className="mt-3 space-y-2.5">
                    <div className="bg-[#0a0d14] border border-[#1e2535] rounded-lg px-3 py-2.5 font-mono text-[11px] text-[#e2e8f0] overflow-x-auto select-all">
                      {issue.command}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        disabled={status?.state === 'running' || isResolved}
                        onClick={() => handleRunAdmin(issue.command, idx)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-medium rounded-lg transition-all"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        </svg>
                        {status?.state === 'running'
                          ? 'Running as Admin...'
                          : isResolved
                            ? 'Berhasil Dijalankan'
                            : 'Run as Admin'}
                      </button>

                      <button
                        onClick={() => handleCopy(issue.command, idx)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1e2535] hover:bg-[#252d3d] text-[#cbd5e1] text-xs font-medium rounded-lg transition-all"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        {copiedIdx === idx ? 'Copied!' : 'Copy Command'}
                      </button>
                    </div>

                    {status?.message && (
                      <p
                        className={`text-[11px] ${
                          status.state === 'success'
                            ? 'text-green-400'
                            : status.state === 'error'
                              ? 'text-red-400'
                              : 'text-[#94a3b8]'
                        }`}
                      >
                        {status.message}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {/* Collapsible Raw Output */}
          {rawOutput && (
            <div className="pt-1">
              <button
                onClick={() => setShowRaw((prev) => !prev)}
                className="flex items-center gap-1.5 text-xs text-[#64748b] hover:text-[#cbd5e1] transition-colors"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`transition-transform ${showRaw ? 'rotate-90' : ''}`}
                >
                  <polyline points="4,2 8,6 4,10" />
                </svg>
                {showRaw ? 'Sembunyikan Raw Output' : 'Lihat Raw Output'}
              </button>

              {showRaw && (
                <pre className="mt-2 bg-[#0a0d14] border border-[#1e2535] rounded-xl p-3.5 text-[11px] font-mono text-[#94a3b8] overflow-x-auto max-h-48 overflow-y-auto whitespace-pre-wrap break-words select-text">
                  {rawOutput}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#1e2535] flex items-center justify-between gap-2 shrink-0">
          <button
            onClick={() => {
              onClose()
              onOpenLogs(server)
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#94a3b8] hover:text-[#e2e8f0] hover:bg-[#1e2535] rounded-lg transition-all"
          >
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 3h10M2 7h7M2 11h5" />
            </svg>
            Open Full Logs
          </button>

          <button
            onClick={onClose}
            className="px-4 py-2 bg-[#252d3d] hover:bg-[#2f394d] text-[#e2e8f0] text-xs font-medium rounded-lg transition-all"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
