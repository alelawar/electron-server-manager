import { useState, useEffect } from "react";
import Sidebar from "./components/Sidebar.jsx";
import Dashboard from "./components/Dashboard.jsx";
import LogViewer from "./components/LogViewer.jsx";
import AddServerModal from "./components/AddServerModal.jsx";
import ErrorLogModal from "./components/ErrorLogModal.jsx";
import Titlebar from "./components/Titlebar.jsx";
import { parseScriptOutput } from "./utils/parseScriptOutput.js";

// Mock data — nanti diganti dari config.json via electronAPI
const INITIAL_SERVERS = [
  {
    id: "1",
    name: "RKP Gaji",
    scriptPath: "/home/ahmad_lesmana/rkp-gaji.sh",
    port: 8000,
    publicUrl: "https://server-dsdm-ipb.vercel.app",
    status: "stopped", // 'running' | 'stopped' | 'loading'
  },
];

export default function App() {
  const [servers, setServers] = useState(() => {
    try {
      const saved = localStorage.getItem("servers");
      return saved ? JSON.parse(saved) : INITIAL_SERVERS;
    } catch {
      return INITIAL_SERVERS;
    }
  });
  const [activeView, setActiveView] = useState("dashboard"); // 'dashboard' | 'logs'
  const [activeServerId, setActiveServerId] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [errorModal, setErrorModal] = useState(null);
  const [logs, setLogs] = useState({}); // { [serverId]: string[] }

  const activeServer = servers.find((s) => s.id === activeServerId) || null;

  useEffect(() => {
    localStorage.setItem("servers", JSON.stringify(servers));
  }, [servers]);

  // Tambah ini setelah useEffect localStorage
  useEffect(() => {
    const checkAllStatus = async () => {
      if (!window.electronAPI) return;

      const updated = await Promise.all(
        servers.map(async (server) => {
          try {
            const result = await window.electronAPI.runCommand(
              server.scriptPath,
              "status",
            );
            const isRunning = result.output.includes("RUNNING");
            return { ...server, status: isRunning ? "running" : "stopped" };
          } catch {
            return { ...server, status: "stopped" };
          }
        }),
      );
      setServers(updated);
    };

    checkAllStatus();
  }, []); 

  const updateServerStatus = (id, status) => {
    setServers((prev) => prev.map((s) => (s.id === id ? { ...s, status } : s)));
  };

  const addServer = (server) => {
    const newServer = {
      ...server,
      id: Date.now().toString(),
      status: "stopped",
    };
    setServers((prev) => [...prev, newServer]);
    setShowAddModal(false);
  };

  const removeServer = (id) => {
    setServers((prev) => prev.filter((s) => s.id !== id));
    if (activeServerId === id) {
      setActiveServerId(null);
      setActiveView("dashboard");
    }
  };

  const appendLog = (serverId, line) => {
    setLogs((prev) => ({
      ...prev,
      [serverId]: [...(prev[serverId] || []), line],
    }));
  };

  const openLogs = (server) => {
    setActiveServerId(server.id);
    setActiveView("logs");
  };

  const handleNavigate = (view) => {
    setActiveView(view);
    if (view === "dashboard") {
      setActiveServerId(null);
    }
  };

  const handleRunAdminCommand = async (server, command) => {
    appendLog(server.id, `\n▶ Running as Admin: ${command}\n`);
    if (window.electronAPI?.runPortForwardAdmin) {
      const res = await window.electronAPI.runPortForwardAdmin(command);
      appendLog(
        server.id,
        res.success ? `✓ ${res.message}\n` : `✗ ${res.message}\n`,
      );
      return res;
    }
    // Dev fallback (browser)
    await new Promise((r) => setTimeout(r, 800));
    const mockRes = {
      success: true,
      message: "[mock] Port forwarding dijalankan sebagai Administrator.",
    };
    appendLog(server.id, `✓ ${mockRes.message}\n`);
    return mockRes;
  };

  const handleCommand = async (server, command) => {
    updateServerStatus(server.id, "loading");

    // Append log header
    appendLog(server.id, `\n▶ Running: ${command.toUpperCase()}\n`);

    try {
      if (window.electronAPI) {
        const result = await window.electronAPI.runCommand(
          server.scriptPath,
          command,
        );
        appendLog(server.id, result.output);
        if (command === "start")
          updateServerStatus(server.id, result.success ? "running" : "stopped");
        if (command === "stop") updateServerStatus(server.id, "stopped");
        if (command === "restart")
          updateServerStatus(server.id, result.success ? "running" : "stopped");

        const parsed = parseScriptOutput(result);
        if (parsed.hasIssue) {
          setErrorModal({ server, command, ...parsed });
        }
      } else {
        // Dev fallback (browser)
        await new Promise((r) => setTimeout(r, 1200));
        appendLog(
          server.id,
          `[mock] Command '${command}' executed on ${server.name}\n`,
        );
        if (command === "start") updateServerStatus(server.id, "running");
        if (command === "stop") updateServerStatus(server.id, "stopped");
        if (command === "restart") updateServerStatus(server.id, "running");
      }
    } catch (err) {
      appendLog(server.id, `Error: ${err.message}\n`);
      updateServerStatus(server.id, "stopped");
      const parsed = parseScriptOutput({
        success: false,
        output: `Error: ${err.message}`,
        stderr: err.message,
      });
      if (parsed.hasIssue) {
        setErrorModal({ server, command, ...parsed });
      }
    }
  };

  return (
    <div className="flex flex-col h-screen bg-[#0f1117] text-[#e2e8f0] overflow-hidden">
      <Titlebar />

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          servers={servers}
          activeView={activeView}
          activeServer={activeServer}
          onNavigate={handleNavigate}
          onSelectServer={openLogs}
          onAddServer={() => setShowAddModal(true)}
        />

        <main className="flex-1 overflow-hidden">
          {activeView === "dashboard" && (
            <Dashboard
              servers={servers}
              onCommand={handleCommand}
              onOpenLogs={openLogs}
              onRemove={removeServer}
              onAddServer={() => setShowAddModal(true)}
            />
          )}
          {activeView === "logs" && activeServer && (
            <LogViewer
              server={activeServer}
              logs={logs[activeServer.id] || []}
              onClear={() =>
                setLogs((prev) => ({ ...prev, [activeServer.id]: [] }))
              }
              onBack={() => handleNavigate("dashboard")}
            />
          )}
        </main>
      </div>

      {showAddModal && (
        <AddServerModal
          onAdd={addServer}
          onClose={() => setShowAddModal(false)}
        />
      )}

      {errorModal && (
        <ErrorLogModal
          data={errorModal}
          onClose={() => setErrorModal(null)}
          onOpenLogs={openLogs}
          onRunAdminCommand={handleRunAdminCommand}
        />
      )}
    </div>
  );
}
