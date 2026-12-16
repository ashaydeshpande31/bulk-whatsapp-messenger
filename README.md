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

### Step 4. Tell it where Chrome is (only if needed)

In the same .env file, find this line, remove the `#` at the start, and check the path is right for your computer:

```
PUPPETEER_EXECUTABLE_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe
```

### Step 5. Try it first in demo mode (nothing is sent)

In .env set `PROVIDER=mock`. Then run `npm start` and open http://localhost:4000, enter your API key, and click around. This is the best way to learn the app without any risk.

### Step 6. Send for real

1. In .env change it to `PROVIDER=webjs` (and stop the server with Ctrl+C)
2. Run `npm start` again and open http://localhost:4000
3. Go to **Connection** and wait up to 3 minutes for the QR code
4. On your phone open WhatsApp, go to Linked devices, Link a device and scan the QR
5. Click **New campaign**, add your numbers, write the message
6. First test with only your own number, then send to the real list

### Problems?

- **No QR code:** close all Chrome windows, press Ctrl+C, run `npm start` again and wait 3 minutes
- **"browser is already running":** a hidden Chrome from the last run is still open. Run this and start again:
  ```powershell
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*wa-session*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  ```
- **Dashboard says key not accepted:** you typed a different key than the one in .env

## Tech

Node.js, Express, SQLite, whatsapp-web.js, Tesseract OCR, plain JavaScript dashboard (no build step).

Run the tests with `npm test`.
