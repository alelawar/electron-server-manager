export function stripAnsi(str = '') {
  return String(str)
    .replace(/\x1B\[[0-9;]*[mGKHF]/g, '')
    .replace(/\u001b\[[0-9;]*[mGKHF]/g, '')
    .replace(/\[[\d;]*m/g, '')
}

const IGNORED_STDERR_PATTERNS = [
  /bash:\s*cannot set terminal process group/i,
  /bash:\s*no job control in this shell/i,
]

function isIgnoredStderrLine(line) {
  return IGNORED_STDERR_PATTERNS.some((pattern) => pattern.test(line))
}

function cleanLinePrefix(line) {
  return line.replace(/^[✗✘✖⚠!]+\s*/, '').trim()
}

function deriveTitle(line, fallback) {
  const cleaned = cleanLinePrefix(line)
  if (!cleaned) return fallback
  if (cleaned.length <= 72) return cleaned
  return `${cleaned.slice(0, 69)}...`
}

export function parseScriptOutput(result = {}) {
  const { success = true, exitCode = null, output = '', stderr = '' } = result
  const cleanOutput = stripAnsi(output).replace(/\r\n/g, '\n')
  const cleanStderr = stripAnsi(stderr).replace(/\r\n/g, '\n')

  const rawLines = cleanOutput.split('\n')
  const lines = rawLines.map((l) => l.trim())
  const consumed = new Set()
  const issues = []

  // 1. Deteksi Port Forwarding Error + ekstrak command netsh
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || consumed.has(i)) continue

    const isPortForwardError =
      /port\s*forward/i.test(line) &&
      (/[✗✘✖]/.test(line) || /\b(error|failed|gagal|admin)\b/i.test(line))

    if (isPortForwardError) {
      consumed.add(i)
      const details = [cleanLinePrefix(line)]
      let extractedCommand = null

      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const nextLine = lines[j]
        if (!nextLine) break
        const cmdMatch = nextLine.match(/(?:^>>\s*)?(netsh\s+interface\s+portproxy\s+.+)$/i)
        if (cmdMatch) {
          extractedCommand = cmdMatch[1].trim()
          consumed.add(j)
          break
        }
      }

      issues.push({
        type: 'port_forward',
        severity: 'error',
        title: 'Port Forwarding Gagal',
        details,
        command: extractedCommand,
      })
    }
  }

  // 2. Deteksi Error & Warning umum dari stdout/output
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || consumed.has(i)) continue

    // Tangkap command netsh tersisa jika sebelumnya tidak ada header "Port forwarding"
    const standaloneNetsh = line.match(/(?:^>>\s*)?(netsh\s+interface\s+portproxy\s+.+)$/i)
    if (standaloneNetsh) {
      consumed.add(i)
      issues.push({
        type: 'port_forward',
        severity: 'error',
        title: 'Port Forwarding Command Diperlukan',
        details: ['Jalankan command berikut sebagai Administrator:'],
        command: standaloneNetsh[1].trim(),
      })
      continue
    }

    const isErrorLine =
      /[✗✘✖]/.test(line) ||
      /^\s*(error|fatal)\s*:/i.test(line) ||
      /timed out after/i.test(line) ||
      /unknown command\s*:/i.test(line)

    const isWarningLine =
      /⚠/.test(line) ||
      /^\s*warn(ing)?\s*:/i.test(line)

    if (isErrorLine) {
      consumed.add(i)
      const details = [cleanLinePrefix(line)]

      // Sertakan baris hint langsung di bawahnya bila relevan (Path, Hint, Check logs, dll)
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const nextLine = lines[j]
        if (!nextLine || consumed.has(j)) break
        if (/^(current path|path|check logs|please edit|usage|hint)\s*:/i.test(nextLine)) {
          details.push(nextLine)
          consumed.add(j)
        } else {
          break
        }
      }

      issues.push({
        type: 'error',
        severity: 'error',
        title: deriveTitle(line, 'Script Error'),
        details,
      })
      continue
    }

    if (isWarningLine) {
      consumed.add(i)
      issues.push({
        type: 'warning',
        severity: 'warning',
        title: deriveTitle(line, 'Script Warning'),
        details: [cleanLinePrefix(line)],
      })
    }
  }

  // 3. Cek stderr yang bermakna (abaikan pesan job-control bawaan bash -ic)
  const meaningfulStderr = cleanStderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !isIgnoredStderrLine(l))

  if (meaningfulStderr.length > 0) {
    const alreadyCaptured = meaningfulStderr.every((errLine) =>
      issues.some((issue) =>
        issue.details.some((d) => d.includes(errLine) || errLine.includes(d))
      )
    )
    if (!alreadyCaptured) {
      issues.push({
        type: 'stderr',
        severity: 'error',
        title: 'Terjadi Error pada Eksekusi Script (stderr)',
        details: meaningfulStderr,
      })
    }
  }

  // 4. Fallback jika exit code != 0 tapi tidak ada pola error yang tertangkap
  const hasErrorIssue = issues.some((issue) => issue.severity === 'error')
  if (!success && !hasErrorIssue) {
    issues.push({
      type: 'exit_code',
      severity: 'error',
      title: `Command gagal dijalankan${exitCode !== null ? ` (exit code ${exitCode})` : ''}`,
      details: [
        cleanOutput.trim()
          ? 'Periksa Raw Output di bawah untuk detail lengkap.'
          : 'Script berhenti dengan status gagal tanpa pesan output.',
      ],
    })
  }

  const severity = issues.some((i) => i.severity === 'error')
    ? 'error'
    : issues.some((i) => i.severity === 'warning')
      ? 'warning'
      : null

  return {
    hasIssue: issues.length > 0,
    severity,
    issues,
    rawOutput: cleanOutput.trim(),
  }
}
