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

    const proc = spawn(
      'wsl.exe',
      ['bash', '-ic', 'bash "$1" "$2" </dev/null', '_', scriptPath, command],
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

    const timeoutTimer = setTimeout(() => {
      proc.kill()
      const output = stdout || stderr
      finish({
        success: false,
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
      finish({ success: false, output: err.message })
    })

    // Jika script sudah exit tapi background process masih menahan pipe terbuka,
    // selesaikan setelah grace period singkat agar tidak menggantung sampai timeout.
    proc.on('exit', (code) => {
      if (!settled) {
        exitGraceTimer = setTimeout(() => {
          proc.stdout?.destroy()
          proc.stderr?.destroy()
          finish({ success: code === 0, output: stdout || stderr || '' })
        }, 500)
      }
    })

    proc.on('close', (code) => {
      finish({ success: code === 0, output: stdout || stderr || '' })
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