# Installing Silverdaw

Silverdaw requires an x64 PC running Windows 10 version 1809 or later
or Windows 11.
The links below point to published builds. The [changelog](CHANGELOG.md)
also covers changes that haven't been released yet.

| Option | Best for | Effort | Updates | Windows integration\* |
| ------ | -------- | ------ | ------------ | --------------------- |
| **[Microsoft Store][store]** | Everyone | One click | Automatic | Full |
| **Signed Windows installer** | Installing without the Store | Run Setup | Manual | Full |
| **Portable download** (zip) | Trying it quickly, no install | Unzip & run | Manual | None |

\* *Windows integration* = a Start-menu entry, the `.silverdaw` file association
(double-click a project to open it), and an entry in **Settings ▸ Apps** for a
clean uninstall.

The [stem separation models](README.md#stem-separation-models) are separate
downloads. You can also use a local copy.

---

## 1. Microsoft Store — recommended

Open [Silverdaw in the Microsoft Store][store] and select **Install**.
The Store manages updates unless you've turned off automatic updates.
To uninstall, open **Settings ▸ Apps**.

---

## 2. Signed Windows installer

1. Download `Silverdaw-<version>-setup.exe` from the [latest release][releases].
2. Run Setup normally, **not** as administrator. It installs for your Windows
   account and adds Silverdaw to the Start menu.
3. Choose whether to add a desktop shortcut. On first install, Setup also
   offers to launch Silverdaw.

You can open `.silverdaw` projects from Explorer. If Windows asks which app
to use, choose Silverdaw. To update, close Silverdaw and run the newer
installer. Running the same version again offers **Repair** and **Remove**.
Neither option removes your projects or preferences.

---

## 3. Portable download (zip)

Download `Silverdaw-<version>.zip` from the [latest release][releases], extract
the entire archive to a folder you can write to and run `Silverdaw.exe`.
The executables inside the zip are digitally signed. Nothing is installed.

To update, close Silverdaw and extract the new zip into a fresh folder.
To remove the app, delete the extracted folder. Keep any projects you've
saved there. Preferences and downloaded models are stored separately.

---

## Troubleshooting: recording is silent

Recording needs Windows to let Silverdaw use your microphone or input device.

If a take comes back silent or the input meter never moves, open **Settings ▸
Privacy & security ▸ Microphone** (on Windows 10, **Privacy ▸ Microphone**).
Enable microphone access for the device and for apps. If Windows lists
**Silverdaw** with its own switch, enable it. For the installer and portable
versions, enable microphone access for **desktop apps**; Silverdaw may not
have an individual switch.

Reopen **Record Audio** and check the input meter. Windows can block the
background audio engine's access without showing a prompt.

---

## Troubleshooting: Silverdaw won't start

If Silverdaw can't connect to its audio engine, check the startup logs.
Silverdaw writes them even when diagnostic logging is off in Preferences.

Open this folder (paste the path into File Explorer's address bar):

```text
%USERPROFILE%\Silverdaw\Diagnostics
```

It contains:

- `startup.log` — a short record of the last launch (app version, backend spawn).
- `backend.log` — the engine's own startup log for the last launch.
- `backend-crash-<timestamp>.log` — failure details if the engine's crash
  handler caught a hard fault. It's timestamped, so a crash report isn't
  overwritten by the next launch.

Copy `startup.log` and `backend.log` before restarting. Each launch
overwrites them.

If Silverdaw does start but you hit a problem, turn on **Preferences ▸ Developer ▸
Write diagnostic logs**, **restart Silverdaw**, and reproduce the issue. Choose
**Help ▸ Send Diagnostic Logs…** to bundle the session logs and startup
diagnostics. Silverdaw shows the local zip in File Explorer and opens an email
draft; nothing is sent automatically. If zip creation fails, it keeps the
prepared folder for you to compress. Review the files, then attach the zip to
the draft or send it to **support@silverdaw.com**.

Silverdaw hides the Windows user profile part of file paths, but logs can
still contain project names, file names and other identifying details.

[releases]: https://github.com/irarainey/silverdaw/releases/latest
[store]: https://apps.microsoft.com/detail/9N8T25L0462F
