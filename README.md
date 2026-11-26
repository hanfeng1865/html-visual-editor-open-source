# HTML Visual Editor

Edit static HTML pages in your browser and save changes back to your local project. HTML Visual Editor is designed for product prototypes, demos, and existing static sites.

## What you can do

- Click an element to edit text, colors, spacing, and other styles. Add, duplicate, move, and align components on the canvas.
- Switch between desktop and phone views while working on the same page.
- Save edits to your project, inspect previous versions, and restore an earlier version when needed.
- Share a read-only preview on your local network or export your project and its local assets as a ZIP.
- Optionally connect AI to discuss a prototype, edit pages, generate flowcharts, or develop requirements for an iteration.

## Run locally

Install [Node.js 22.13 or newer](https://nodejs.org/), then download or clone this repository. From its root folder, run:

```bash
npm ci
npx playwright install chromium --only-shell
npm start
```

Open [the editor](http://127.0.0.1:4174/editor/editor.html) in your browser. Keep the terminal running while you edit. Press **Ctrl+C** to stop it. The server listens on your computer by default. Only open projects you trust, since their scripts run in the preview.

On Linux, use `npx playwright install --with-deps chromium --only-shell` to install the browser and its system dependencies. If port 4174 is busy, choose an available port, for example `node dev-server.mjs --port 44174`, and open the address printed in the terminal.

## Make your first edit

The current editor interface is in Simplified Chinese. The labels below match the buttons you’ll see.

1. In **Open Project Folder** (`打开项目文件夹`), select `examples/demo`. To keep the bundled example intact, copy it to another folder first. On Windows and Linux, paste the folder’s full path into the dialog.
2. Switch to **Edit** (`编辑`). Double-click some text to change it, or select an element to adjust its appearance.
3. Click **Save to Project** (`保存到项目`) to write the changes to your project files. Use **Preview** (`预览`) to try the page’s interactions.

To work on your own project, open the folder containing its HTML, CSS, JavaScript, and assets. Use the **Page** (`页面`) menu to switch between HTML files. For projects that use a build step, open the generated static files. The editor saves changes to those generated files.

Sharing and exporting save pending edits to the project first. Local network links are restored when the editor restarts and stay active until you stop sharing.

## Connect AI (optional)

Open **AI Chat** (`AI 对话`), then **AI Connection** (`AI 连接`). Enter the endpoint, model, and API key for a compatible Chat Completions provider, or install a supported local coding tool and select it in the editor.

The configured provider or tool can receive relevant project files, attachments, or screenshots. AI edits are saved to the project after verification. Visual editing and local saves work without an AI connection.

## Run the tests

```bash
npm test
```

## License

HTML Visual Editor is released under the [MIT License](LICENSE). Third-party materials retain their own license notices.
