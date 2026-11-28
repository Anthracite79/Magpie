const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const isMac = process.platform === 'darwin';

// Use the same userData folder in both dev (electron .) and the packaged .app
// so the user's invoices carry over when they install the build.
app.setName('MAGPIE');

function storePath() {
  return path.join(app.getPath('userData'), 'store.json');
}

function loadStore() {
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {
      business: {
        name: '',
        address: '',
        email: '',
        phone: '',
        website: '',
        logoDataUrl: '',
      },
      clients: [],
      documents: [],
      nextInvoiceNumber: 1001,
      nextQuoteNumber: 2001,
    };
  }
}

function saveStore(store) {
  fs.writeFileSync(storePath(), JSON.stringify(store, null, 2));
}

let mainWindow;
let splashWindow;

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 360, height: 420,
    frame: false, transparent: true, alwaysOnTop: true, resizable: false,
    backgroundColor: '#00000000',
  });
  const logoUrl = 'file://' + path.join(__dirname, 'logo.png').replace(/ /g, '%20');
  splashWindow.loadURL('data:text/html,' + encodeURIComponent(
    `<body style="margin:0;background:transparent;display:grid;place-items:center;height:100vh;-webkit-user-select:none">
       <img src="${logoUrl}" style="max-width:90%;max-height:90%;animation:p 1.2s ease-in-out infinite alternate">
       <style>@keyframes p{from{opacity:.55}to{opacity:1}}</style>
     </body>`
  ));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f5f5f7',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile('index.html');
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    splashWindow?.destroy();
    splashWindow = null;
  });
}

app.whenReady().then(() => {
  createSplash();
  createWindow();

  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Invoice',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow?.webContents.send('menu:new', 'invoice'),
        },
        {
          label: 'New Quote',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => mainWindow?.webContents.send('menu:new', 'quote'),
        },
        { type: 'separator' },
        {
          label: 'Export PDF…',
          accelerator: 'CmdOrCtrl+E',
          click: () => mainWindow?.webContents.send('menu:export-pdf'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

ipcMain.handle('store:load', () => loadStore());

ipcMain.handle('store:save', (_e, store) => {
  saveStore(store);
  return true;
});

ipcMain.handle('dialog:pickImage', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a logo',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = result.filePaths[0];
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  const data = fs.readFileSync(filePath);
  return `data:${mime};base64,${data.toString('base64')}`;
});

ipcMain.handle('pdf:export', async (_e, { html, suggestedName }) => {
  const saveResult = await dialog.showSaveDialog(mainWindow, {
    title: 'Save PDF',
    defaultPath: `${suggestedName || 'invoice'}.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) return { ok: false };

  const pdfWin = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: false, sandbox: true },
  });

  try {
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    // Give web fonts / images a tick to settle
    await new Promise((r) => setTimeout(r, 250));

    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'Letter',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      preferCSSPageSize: true,
    });
    fs.writeFileSync(saveResult.filePath, pdfBuffer);
    shell.showItemInFolder(saveResult.filePath);
    return { ok: true, path: saveResult.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    pdfWin.destroy();
  }
});
