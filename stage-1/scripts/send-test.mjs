#!/usr/bin/env node
/**
 * Send a single test email of a Stage 1 issue HTML file via Postmark.
 *
 * Usage:
 *   POSTMARK_SERVER_TOKEN=... node stage-1/scripts/send-test.mjs \
 *     --to you@example.com \
 *     --file stage-1/issue-001.html \
 *     --subject "Eight reasons to put on real pants this weekend" \
 *     --stream IndependenceSentinelBroadcast \
 *     [--dry-run]
 */

import fs from 'node:fs'
import path from 'node:path'

function parseArgs(argv) {
  const args = {
    file: 'stage-1/issue-001.html',
    subject: 'Eight reasons to put on real pants this weekend',
    from: 'The Sentinel <noreply@independencesentinel.com>',
    stream: process.env.POSTMARK_MESSAGE_STREAM || 'broadcast',
    tag: 'issue-001-test',
    dryRun: false,
    to: '',
  }

  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--dry-run') {
      args.dryRun = true
    } else if (flag.startsWith('--')) {
      const key = flag.slice(2)
      const val = argv[++i]
      if (key === 'to') args.to = val
      else if (key === 'file') args.file = val
      else if (key === 'subject') args.subject = val
      else if (key === 'from') args.from = val
      else if (key === 'stream') args.stream = val
      else if (key === 'tag') args.tag = val
    }
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv)

  if (!args.to || !args.to.includes('@')) {
    console.error('Error: pass --to <email>')
    process.exit(1)
  }

  const filePath = path.resolve(process.cwd(), args.file)
  if (!fs.existsSync(filePath)) {
    console.error(`Error: file not found: ${filePath}`)
    process.exit(1)
  }

  const rawHtml = fs.readFileSync(filePath, 'utf8')
  const htmlBody = rawHtml
    .replaceAll(
      '{{UNSUBSCRIBE_URL}}',
      'https://independencesentinel.com/unsubscribe?token=test-preview'
    )
    .replaceAll(
      '{{PREFERENCES_URL}}',
      `https://independencesentinel.com/preferences?email=${encodeURIComponent(args.to)}`
    )

  const payload = {
    From: args.from,
    To: args.to,
    Subject: `[TEST] ${args.subject}`,
    HtmlBody: htmlBody,
    Tag: args.tag,
    MessageStream: args.stream,
    TrackOpens: true,
    TrackLinks: 'HtmlOnly',
    Headers: [
      { Name: 'X-Auto-Response-Suppress', Value: 'OOF, AutoReply' },
      { Name: 'Precedence', Value: 'bulk' },
    ],
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          from: payload.From,
          to: payload.To,
          subject: payload.Subject,
          stream: payload.MessageStream,
          htmlBytes: Buffer.byteLength(payload.HtmlBody, 'utf8'),
        },
        null,
        2
      )
    )
    return
  }

  const token = process.env.POSTMARK_SERVER_TOKEN
  if (!token) {
    console.error('Error: POSTMARK_SERVER_TOKEN environment variable is required.')
    process.exit(1)
  }

  const res = await fetch('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': token,
    },
    body: JSON.stringify(payload),
  })

  const data = await res.json()
  if (!res.ok) {
    console.error('Postmark send failed:', res.status, JSON.stringify(data, null, 2))
    process.exit(1)
  }

  console.log('Test email sent via Postmark:', JSON.stringify({
    To: data.To,
    MessageID: data.MessageID,
    SubmittedAt: data.SubmittedAt,
    ErrorCode: data.ErrorCode,
    Message: data.Message,
  }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
