# Bulk WhatsApp Messenger

Upload a list of phone numbers, write one message, and send it to everyone. No saving numbers one by one.

## The problem i faced

My senior gave me a big list of mobile numbers and said "send this message to all of them on WhatsApp".
The normal way is to save every number in the phone first, then send the message one by one. For hundreds of students this takes hours and its very boring.

## My solution

I built a small web app that runs on my own computer.

1. Upload a file with the numbers (CSV, Excel, PDF, or even a photo / screenshot of the list).
2. Check the numbers. The app cleans them, removes duplicates and shows the wrong ones.
3. Write the message. You can use `{name}` to personalise it and attach an image or PDF.
4. Send. Messages go out slowly, one by one, and you can watch it live.

## Features

- Reads CSV, Excel, PDF and photos (OCR), with a table to fix any mistake before sending
- Or just type the numbers yourself
- Removes duplicates and invalid numbers
- Personal messages with `{name}`
- Sends slowly, with a daily limit and a warm-up, so the number is less likely to get restricted
- Pause, resume and retry failed messages
- Anyone who replies STOP is never messaged again
- Live progress and Excel / CSV reports
- Privacy page: blur names and numbers, auto-lock, delete all data
- Everything stays on your computer. No tracking, no cloud

## Safety (please read)

This tool uses the unofficial WhatsApp Web method (you scan a QR code). WhatsApp does not allow automation, so your number **can get restricted**.

- Use a spare number, not your main one
- Message only people who agreed to hear from you
- Keep the daily limit low (default is 30)

For a big public service use the official WhatsApp Business Cloud API instead. This app supports that too (`PROVIDER=cloud`).

## How to download and run (Windows)

What you need first:

- [Node.js](https://nodejs.org) version 22.5 or newer (check with `node -v`)
- Google Chrome
- [Git](https://git-scm.com) (or just download the zip from GitHub)

### Step 1. Download and install

Open PowerShell and run:

```powershell
git clone https://github.com/ashaydeshpande31/bulk-whatsapp-messenger.git
cd bulk-whatsapp-messenger
npm install
```

### Step 2. Make your .env file

```powershell
copy .env.example .env
```

### Step 3. Make your own API key

The API key is the password of your dashboard. Make a random one with this command:

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 32 | ForEach-Object {[char]$_})
```

It prints 32 random letters and numbers, like `aB3xK9...`. Copy that.

Now open the .env file in Notepad:

```powershell
notepad .env
```

Find the line that says `API_KEY=` and paste your random key after it, with no spaces and no quotes:

```
API_KEY=paste-your-random-characters-here
```

Save the file. Keep this key somewhere safe, you will type it on the dashboard login. **Never share it and never upload your .env file to GitHub.**

### Step 4. Chrome (usually nothing to do)

The app finds Google Chrome (or Microsoft Edge) by itself. When you start it, look for the line `Browser for WhatsApp Web` in the server window, it shows which one it found.

Only if it says it cannot find Chrome: open .env, find the line below, remove the `#` at the start and put the right path for your computer:

```
PUPPETEER_EXECUTABLE_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe
```

### Step 5. Try it first in demo mode (nothing is sent)

Run `npm start` and open http://localhost:4000, enter your API key and click around. Go to **Connection**: at the top there is a switch, **Demo mode** (nothing is sent) and **Real mode**. Stay on Demo first. An orange bar at the top tells you when demo mode is on. This is the best way to learn the app without any risk.

### Step 6. Send for real

1. Open **Connection** and click **Real mode**, then confirm (no need to edit .env or restart)
2. Wait up to 3 minutes for the QR code
3. On your phone open WhatsApp, go to Linked devices, Link a device and scan the QR
4. Click **New campaign**, add your numbers, write the message
5. First test with only your own number, then send to the real list

You can only switch while no campaign is running, waiting or paused. The app remembers your choice next time. (The PROVIDER line in .env only decides the very first start.)

### Want to use it from your phone with the laptop off?

See **DEPLOY.md**. It runs the app on a cloud server. Read the safety notes there first.

### Problems?

- **"Could not find Chrome":** install Google Chrome, or do Step 4 above. Then restart
- **No QR code:** close all Chrome windows, press Ctrl+C, run `npm start` again and wait 3 minutes
- **"browser is already running":** a hidden Chrome from the last run is still open. Run this and start again:
  ```powershell
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*wa-session*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  ```
- **Dashboard says key not accepted (or wont unlock):**
  1. Stop the server with Ctrl+C and run `npm start` again. The server reads .env only when it starts, so a key you changed later is not used until you restart
  2. Look at the server window. It prints a line like `API_KEY loaded from .env: 32 characters`. If the number is not the length of your key, the .env file is wrong. If it says the key is still the example value, you did not save your change
  3. Open .env with `notepad .env` and check there is only ONE `API_KEY=` line, with no spaces, no quotes and no `#` in front
  4. Make sure the file is really named `.env` (not `.env.txt`). Check with `dir .env*`
  5. Type the key into the dashboard exactly as in .env. Copy and paste it, do not retype

## Tech

Node.js, Express, SQLite, whatsapp-web.js, Tesseract OCR, plain JavaScript dashboard (no build step).

Run the tests with `npm test`.
