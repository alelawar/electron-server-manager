const { app, BrowserWindow, ipcMain, Tray, Menu } = require('electron')
const { exec, spawn } = require('child_process')
const path = require('path')


let mainWindow, tray

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900, height: 650,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true
    },
    frame: false,
  })

  // Dev: load Vite dev server | Prod: load built file
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

// Jalanin command WSL
ipcMain.handle('server:command', async (event, { scriptPath, command }) => {
  const allowedCommands = ['start', 'stop', 'restart', 'status']
  if (!allowedCommands.includes(command)) {
    return { success: false, output: `Invalid command: ${command}` }
  }

  const timeoutMs = command === 'status' ? 30000 : 60000

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let exitGraceTimer = null

    const safeScriptPath = String(scriptPath || '').replace(/'/g, `'\\''`)

    const proc = spawn(
      'wsl.exe',
      ['--exec', 'bash', '-ic', `bash '${safeScriptPath}' ${command} </dev/null`],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }
    )

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timeoutTimer)
      if (exitGraceTimer) clearTimeout(exitGraceTimer)
      resolve(result)
    }

    const buildOutput = () => {
      const cleanStdout = stdout.trimEnd()
      const cleanStderr = stderr.trimEnd()
      if (cleanStdout && cleanStderr) return `${cleanStdout}\n${cleanStderr}`
      return cleanStdout || cleanStderr || ''
    }

    const timeoutTimer = setTimeout(() => {
      proc.kill()
      const output = buildOutput()
      finish({
        success: false,
        exitCode: null,
        stderr,
        output: `${output ? output + '\n' : ''}Command '${command}' timed out after ${timeoutMs / 1000}s`,
      })
    }, timeoutMs)

    proc.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    proc.on('error', (err) => {
      finish({ success: false, exitCode: null, stderr: err.message, output: err.message })
    })

    // Jika script sudah exit tapi background process masih menahan pipe terbuka,
    // selesaikan setelah grace period singkat agar tidak menggantung sampai timeout.
    proc.on('exit', (code) => {
      if (!settled) {
        exitGraceTimer = setTimeout(() => {
          proc.stdout?.destroy()
          proc.stderr?.destroy()
          finish({ success: code === 0, exitCode: code, stderr, output: buildOutput() })
        }, 500)
      }
    })

    proc.on('close', (code) => {
      finish({ success: code === 0, exitCode: code, stderr, output: buildOutput() })
    })
  })
})

// Jalankan netsh portproxy sebagai Administrator (dengan validasi ketat)
ipcMain.handle('system:run-port-forward-admin', async (event, { command }) => {
  if (typeof command !== 'string') {
    return { success: false, message: 'Command tidak valid.' }
  }

  const trimmed = command.trim()
  const match = trimmed.match(
    /^netsh\s+interface\s+portproxy\s+(add|delete)\s+v4tov4\s+listenport=(\d+)\s+listenaddress=([\d.]+)(?:\s+connectport=(\d+)\s+connectaddress=([\d.]+))?$/i
  )

  if (!match) {
    return {
      success: false,
      message: 'Format command tidak diizinkan untuk Run as Admin (hanya mendukung netsh interface portproxy).',
    }
  }

  const [, action, listenPort, listenAddress, connectPort, connectAddress] = match
  const netshArgs = [
    'interface',
    'portproxy',
    action.toLowerCase(),
    'v4tov4',
    `listenport=${listenPort}`,
    `listenaddress=${listenAddress}`,
  ]

  if (action.toLowerCase() === 'add') {
    if (!connectPort || !connectAddress) {
      return { success: false, message: 'Parameter connectport/connectaddress tidak lengkap.' }
    }
    netshArgs.push(`connectport=${connectPort}`, `connectaddress=${connectAddress}`)
  }

  const psArgList = netshArgs.map((a) => `'${a}'`).join(',')
  const psScript = `try { $p = Start-Process -FilePath 'netsh.exe' -ArgumentList ${psArgList} -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode } catch { Write-Error $_.Exception.Message; exit 1 }`

  return new Promise((resolve) => {
    let stderr = ''
    const proc = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    proc.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    proc.on('error', (err) => {
      resolve({ success: false, message: err.message })
    })

    proc.on('close', (code) => {
      if (code === 0) {
        resolve({ success: true, message: 'Port forwarding berhasil dikonfigurasi sebagai Administrator.' })
      } else {
        const cleanErr = stderr.trim()
        const isCanceled = /canceled|cancelled|dibatalkan/i.test(cleanErr)
        resolve({
          success: false,
          message: isCanceled
            ? 'Permintaan akses Administrator (UAC) dibatalkan.'
            : cleanErr || `Gagal menjalankan command (exit code ${code}).`,
        })
      }
    })
  })
})
// Stream log real-time
ipcMain.on('server:stream-log', (event, { scriptPath }) => {
  const proc = spawn('wsl', ['bash', scriptPath, 'logs'])
  proc.stdout.on('data', (data) => {
    event.sender.send('log:data', data.toString())
  })
})

// ✅ HANDLE WINDOW CONTROL
ipcMain.on('window:close', () => {
  mainWindow.close()
})

ipcMain.on('window:minimize', () => {
  mainWindow.minimize()
})

ipcMain.on('window:maximize', () => {
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow.maximize()
  }
})

ipcMain.on('window:close-and-shutdown', () => {
  // Jalanin wsl --shutdown as administrator
  exec(
    'powershell.exe -Command "Start-Process wsl.exe -ArgumentList \'--shutdown\' -Verb RunAs -Wait"',
    { timeout: 30000 },
    (err) => {
      // Tutup app regardless berhasil atau gagal
      mainWindow.destroy()
      app.quit()
    }
  )
})

app.whenReady().then(createWindow)