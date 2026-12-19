# Local Mind

Private AI that runs on your own Windows PC. No account, no cloud: models run on your graphics chip (or the CPU) and keep working offline once downloaded.

**[Download the latest Windows version](../../releases/latest)**

## What it does

- Runs open models locally with [llama.cpp](https://github.com/ggml-org/llama.cpp) (Vulkan graphics, automatic CPU fallback).
- Model library with resumable downloads, plus an "Add" box for any GGUF repo on Hugging Face.
- Optional web search (off by default): searches the web, reads the top pages and answers with source links.
- Picture input with vision models (Gemma 3 Vision).
- Reasoning models show their work in a collapsible "Thought process".

## Install

1. Download `Local-Mind-Windows.zip` from the latest release and unzip the whole folder.
2. Double-click `Local Mind.exe`. If Windows says "Windows protected your PC", click More info, then Run anyway (the app is not code-signed yet).
3. Pick a model and press Download. Models are saved in `%APPDATA%\Local Mind\models`.

Needs Windows 10 or 11 (64-bit). 8 GB of RAM is enough for small models; more RAM allows bigger ones.

## Privacy

Chats stay on your PC and are not saved to disk. The app only uses the internet to download models from Hugging Face and, if you tick "Search the web", to send your question to a search engine and open the top results.

## Models and licenses

Models are not bundled. Each one is downloaded from Hugging Face under its own license (for example Qwen3: Apache-2.0, Phi-4-mini: MIT, Llama: Meta Llama license, Gemma: Gemma terms). Check the model page before redistributing anything.

## Build from source (Windows)

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run engine   # downloads the llama.cpp engine into src/bin
npm start        # runs the app
npm run dist     # builds dist/Local-Mind-Windows.zip
```

The GitHub Action "Build Windows app" does the same in the cloud (Actions tab, Run workflow).

## Known limits

- Web search reads DuckDuckGo's public HTML page, which can change or rate-limit.
- No saved chat history, image generation or PDF reading yet.
- Not code-signed, so Windows shows a warning on first run.

## Credits

Made by Ahnaf T. and Claude (Anthropic). Built on [Electron](https://www.electronjs.org) (MIT) and [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT).

## License

[MIT](LICENSE)
