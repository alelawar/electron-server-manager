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

// Update project di WSL (baca PROJECT_PATH dari .sh tanpa mengubah file .sh)
ipcMain.handle('server:update', async (event, { scriptPath }) => {
  const timeoutMs = 120000

  const updateBashScript = `
SCRIPT_PATH="$1"

if [ -z "$SCRIPT_PATH" ] || [ ! -f "$SCRIPT_PATH" ]; then
  echo "✗ Error: File script tidak ditemukan di WSL!"
  echo "Path: $SCRIPT_PATH"
  exit 1
fi

PROJECT_PATH=$(grep -E '^[[:space:]]*PROJECT_PATH=' "$SCRIPT_PATH" | head -n 1 | sed -E 's/^[[:space:]]*PROJECT_PATH=//; s/[[:space:]]*#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//; s/^["'"'"']//; s/["'"'"']$//' | tr -d '\\r')
PROJECT_PATH="\${PROJECT_PATH/#\\~/$HOME}"
PROJECT_PATH="\${PROJECT_PATH//\\$HOME/$HOME}"

if [ -z "$PROJECT_PATH" ]; then
  echo "✗ Error: Variabel PROJECT_PATH tidak ditemukan di dalam script!"
  echo "Path: $SCRIPT_PATH"
  exit 1
fi

if [ ! -d "$PROJECT_PATH" ]; then
  echo "✗ Error: Direktori project tidak ditemukan!"
  echo "Path: $PROJECT_PATH"
  exit 1
fi

cd "$PROJECT_PATH" || {
  echo "✗ Error: Tidak dapat masuk ke direktori project!"
  echo "Path: $PROJECT_PATH"
  exit 1
}

if ! command -v git >/dev/null 2>&1; then
  echo "✗ Error: Git tidak terinstall di WSL!"
  exit 1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "✗ Error: Direktori project bukan Git repository!"
  echo "Path: $PROJECT_PATH"
  exit 1
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
echo "⚙ Checking repository ($BRANCH) at $PROJECT_PATH..."

DIRTY_FILES=$(git status --porcelain 2>/dev/null)
if [ -n "$DIRTY_FILES" ]; then
  echo "✗ Error: Git pull dibatalkan karena ada perubahan lokal yang belum di-commit!"
  echo "Hint: Jalankan 'git status' atau 'git stash' di WSL terlebih dahulu."
  echo "$DIRTY_FILES" | head -n 10
  exit 1
fi

BEFORE_HEAD=$(git rev-parse --short HEAD 2>/dev/null || echo "")

echo "⚙ Menjalankan git pull --ff-only..."
GIT_OUTPUT=$(GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git pull --ff-only </dev/null 2>&1)
GIT_EXIT=$?

if [ $GIT_EXIT -ne 0 ]; then
  if echo "$GIT_OUTPUT" | grep -qiE "Could not resolve host|unable to access|Connection timed out|Connection refused|Network is unreachable|Temporary failure in name resolution"; then
    echo "✗ Error: Gagal terhubung ke GitHub (masalah jaringan / DNS WSL)."
    echo "Hint: Periksa koneksi internet atau konfigurasi DNS di WSL."
  elif echo "$GIT_OUTPUT" | grep -qiE "Authentication failed|Permission denied \\(publickey\\)|could not read Username|Invalid username or password|Repository not found"; then
    echo "✗ Error: Autentikasi Git / SSH gagal."
    echo "Hint: Periksa SSH key atau Git credential/token di WSL."
  elif echo "$GIT_OUTPUT" | grep -qiE "Not possible to fast-forward|divergent branches|CONFLICT|Your local changes|unmerged files"; then
    echo "✗ Error: Branch tidak bisa di-pull otomatis (conflict atau branch diverge)."
    echo "Hint: Selesaikan merge/rebase secara manual di WSL."
  else
    echo "✗ Error: Git pull gagal (exit code $GIT_EXIT)."
  fi
  echo "$GIT_OUTPUT"
  exit $GIT_EXIT
fi

AFTER_HEAD=$(git rev-parse --short HEAD 2>/dev/null || echo "")
if [ -n "$BEFORE_HEAD" ] && [ "$BEFORE_HEAD" = "$AFTER_HEAD" ]; then
  echo "✓ Project sudah versi terbaru ($BRANCH @ $AFTER_HEAD)"
  echo "__UPDATE_STATUS__:up_to_date"
else
  echo "✓ Git pull berhasil ($BRANCH: $BEFORE_HEAD -> $AFTER_HEAD)"
  git log --oneline "$BEFORE_HEAD..$AFTER_HEAD" 2>/dev/null | head -n 10
  echo "__UPDATE_STATUS__:updated"
fi

if [ -f "$PROJECT_PATH/artisan" ]; then
  echo "⚙ Menjalankan php artisan optimize:clear..."
  CLEAR_OUTPUT=$(php artisan optimize:clear </dev/null 2>&1)
  CLEAR_EXIT=$?
  if [ $CLEAR_EXIT -eq 0 ]; then
    echo "✓ Laravel cache berhasil dibersihkan (php artisan optimize:clear)"
  else
    echo "⚠ Warning: php artisan optimize:clear gagal (exit code $CLEAR_EXIT)"
    echo "$CLEAR_OUTPUT"
  fi
else
  echo "⚠ Warning: File artisan tidak ditemukan, skip optimize:clear."
fi

exit 0
`

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false

    const proc = spawn(
      'wsl.exe',
      ['--exec', 'bash', '-ic', updateBashScript, 'bash', String(scriptPath || '')],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }
    )

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timeoutTimer)
      resolve(result)
    }

    const buildResult = (code) => {
      const updated = /__UPDATE_STATUS__:updated/.test(stdout)
      const upToDate = /__UPDATE_STATUS__:up_to_date/.test(stdout)
      const cleanStdout = stdout
        .replace(/^__UPDATE_STATUS__:(?:updated|up_to_date)\r?\n?/gm, '')
        .trimEnd()
      const cleanStderr = stderr.trimEnd()
      const output =
        cleanStdout && cleanStderr
          ? `${cleanStdout}\n${cleanStderr}`
          : cleanStdout || cleanStderr || ''

      return {
        success: code === 0,
        exitCode: code,
        stderr,
        output,
        updated,
        upToDate,
      }
    }

    const timeoutTimer = setTimeout(() => {
      proc.kill()
      const res = buildResult(null)
      finish({
        ...res,
        success: false,
        output: `${res.output ? res.output + '\n' : ''}Command 'update' timed out after ${timeoutMs / 1000}s`,
      })
    }, timeoutMs)

    proc.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    proc.on('error', (err) => {
      finish({
        success: false,
        exitCode: null,
        stderr: err.message,
        output: err.message,
        updated: false,
        upToDate: false,
      })
    })

    proc.on('close', (code) => {
      finish(buildResult(code))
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