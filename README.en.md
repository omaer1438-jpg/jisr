# Jisr (جسر)

[العربية](README.md)

All your AI accounts in one conversation. A Windows app that brings Claude, ChatGPT, Gemini and Muse together, in Arabic and English.

## Download

### [⬇ Download Jisr for Windows](https://github.com/omaer1438-jpg/jisr/releases/latest/download/Jisr-Setup.exe)

1. Click the link above to download `Jisr-Setup.exe` (about 125 MB).
2. Open it. It installs by itself, opens Jisr, and adds a desktop shortcut.
3. Jisr opens in Arabic. Press **English** on the first screen, or go to Settings → **اللغة · Language**.
4. Add your accounts in Settings.

If you see a blue screen saying "Windows protected your PC", choose **More info**, then **Run anyway**. It appears because the file has no paid digital signature.

- Needs 64-bit Windows 10 or 11. No administrator rights needed.
- To update: Settings → Update → "Download the latest version". Close Jisr and open the file. Your chats and accounts stay.
- Subscriptions don't need VS Code: if the official program is missing (Claude Code, Codex, Antigravity or Muse Code), Jisr installs it the first time and then opens the sign-in page. This uses winget, which is included in Windows 11 and most Windows 10 PCs.
- Already signed in in VS Code? "Link the account from VS Code" links it in one click, with no new sign-in.
- Accounts with an API key need nothing else.

## What it supports

### Accounts

| Account | With your subscription or sign-in | With an API key |
|---|---|---|
| **Claude** | ✅ Pro and Max, through Claude Code | ✅ |
| **ChatGPT** | ✅ Plus and Pro, through Codex | ✅ |
| **Gemini** | ✅ One Google account, through Antigravity | ✅ |
| **Muse** | ✅ Chat only, with a paid Meta subscription | ✅ |

- You can add more than one account from the same company, and choose the model and effort for each.
- Usage and reset times are shown for Claude and ChatGPT subscriptions.

### Files and tools

| | Supported |
|---|---|
| **Attachments** | Images, PDF, Word, Excel, PowerPoint, text and code files, ZIP, and another Jisr chat |
| **Import** | Your old chats from the official Claude and ChatGPT export files |
| **Building** | Files in a folder you choose, the terminal, Git, and HTML and SVG preview inside the chat |
| **Voice** | Speak and it types, on your PC, without your voice leaving it. The voice model is tuned for Arabic (Saudi dialect) |
| **Images** | Generated with an OpenAI key |
| **Video** | Generated with a Google key |
| **Obsidian** | Reads Excalidraw boards and adds to them, and erases nothing |
| **Plugins** | Claude plugins, ChatGPT apps, and any MCP server on your PC |
| **VS Code** | Claude Code can read Jisr's chats and ask your accounts |

Windows only for now.

## What it does

- All your accounts in one conversation: switch between them by name, or with a sentence like "if your limit runs out, switch to @ChatGPT".
- A team of 1 to 8 agents, each with its own role and model, working in order or all together.
- Send messages while they work: the message reaches them mid-task or waits its turn.
- Build programs from the chat: each chat has a project folder, there are three permission levels, and dangerous commands always ask you.
- "Download the files" saves what was built as a ZIP.

Switching between two accounts of the same company happens when you click, not automatically.

## Run from source

```
npm install
npm run build
npm start
```

`npm run dist` builds the installer in `dist/`. `npm test` runs on fake servers and never talks to a real AI.

The text in the code is Arabic, and its translation is in `i18n/en.json`. New text without a translation stops the build and tells you where it is.

## What isn't uploaded here

Chats, the database and API keys are stored on your PC outside this folder, and are not part of this repository.

## Rights

Jisr is an independent program. It is not affiliated with or endorsed by Anthropic, OpenAI, Google or Meta. Each account works through its company's official program or your own key, under that company's terms.

© 2026 Omar Al Olayan. All rights reserved. See [LICENSE](LICENSE).
