# Sage

Sage is a personal assistant for Windows 10 and 11. Talk or type in Hindi, Urdu, English or
Hinglish. She answers in her own voice and can do things on your PC.

## Set up

1. Run `Sage-Setup-0.1.2.exe`. Windows may say "Windows protected your PC", because the installer
   is not signed. Choose **More info**, then **Run anyway**.
2. Get a free Gemini key at <https://aistudio.google.com/apikey>.
3. In Sage, open **Settings**, paste the key and press **Save**. You should see "The key works."
4. Under **Voice**, press **Install voice** if it is not installed yet. It downloads about 6 GB
   once. You can pause it and continue later.
5. If Sage says the voice clip is missing, press **Change voice clip** and choose a clear recording
   of 10 seconds or more. Only use a voice you have permission to use.

Her own voice needs an NVIDIA graphics card with about 4 GB of free memory. Without one, choose
**Gemini voice** in Settings.

## Use

| To do this | Press |
| --- | --- |
| Talk to Sage | The mic button, or Ctrl + Alt + S |
| Interrupt her | Start talking |
| Stop everything | The red button, or Ctrl + Alt + X |

Try saying:

- "Chrome kholo"
- "Downloads mein PDF dhoondo"
- "Volume 40 karo"
- "Meri screen par kya hai?"
- "Das minute baad yaad dilana"

Sage always asks before she deletes or replaces files, closes a window, clicks, or shuts down the
PC. Deleted files go to the Recycle Bin. She never makes payments or types passwords.

## Privacy

- Chats, memories and the voice clip stay on your PC. Your Gemini key is encrypted by Windows.
- What you say or type, your memories, and any picture Sage looks at are sent to Google Gemini.
  With a free key, Google may use this to improve its products.
- Sage sees your screen or camera only when you ask or turn sharing on. A yellow label shows it.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| The key doesn't work | Make a new key and paste it in Settings |
| The free limit is used up | Wait, or pick another model in Settings |
| Sage can't hear you | Check Windows Settings > Privacy & security > Microphone |
| Her voice stops or is slow | Close games, and plug in the laptop |
| A shortcut does nothing | Another app uses it. Choose new keys in Settings |

To remove Sage, uninstall it in Windows Settings. Then delete `%LOCALAPPDATA%\Sage` (the voice) and
`%APPDATA%\Sage` (chats, memories and the key) if you want those gone too.

## For developers

You need Node.js 24 and [uv](https://docs.astral.sh/uv/).

```
npm install
npm run dev          # start in development
npm run dist         # build the installer into dist/
npm test             # unit tests
npm run test:ui      # layout at every size (run "npm run build" before these)
npm run test:chat    # chat, tools, approvals, memory
npm run test:input   # typing and clicking, takes over the mouse for a few seconds
npm run test:voice   # a spoken conversation with the local voice
```

The tests use a stand-in for Gemini, so they need no key.

| Folder | What is in it |
| --- | --- |
| `src/main` | Gemini, tools, approvals, database and voice control |
| `src/renderer` | The interface |
| `voice-service` | The local voice (Chatterbox Multilingual) |
| `assets/character` | Add `sage-listening.webp`, `sage-speaking.webm` and so on to change how she looks |

Her own voice is made with Chatterbox Multilingual (MIT licence), which adds an inaudible watermark
to everything it says.
