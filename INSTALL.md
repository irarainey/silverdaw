# Installing Silverdaw

**Latest version: [2.0.0](CHANGELOG.md#200)** (not yet released).
The download links below point to the latest published release.

Version 2.0.0 adds a **Light** theme under
**Edit ▸ Preferences… ▸ General**. **Dark** remains the default.

Silverdaw is a Windows desktop application (Windows 10 version 1809 or later, or
Windows 11, 64-bit). There are three ways to get it. The **Microsoft Store**
is the easiest and recommended option.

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

Install Silverdaw in one click from the Microsoft Store:

- **[apps.microsoft.com/detail/9N8T25L0462F][store]**

Microsoft signs and distributes the package, so there are no security prompts, and updates arrive automatically.

**Pros**

- Easiest install — one click, no setup.
- No security warnings.
- Automatic updates.
- Clean install and uninstall managed by Windows.
- Full Windows integration (Start menu + file association).

**Cons**

- None to speak of — this is the recommended option for most people.

---

## 2. Signed Windows installer

1. Download `Silverdaw-<version>-setup.exe` from the [latest release][releases].
2. Run Setup normally, **not** as administrator. It installs for your Windows
   account and adds Silverdaw to the Start menu.
3. Choose whether to add a desktop shortcut and launch Silverdaw when Setup
   finishes.

You can open `.silverdaw` projects from Explorer. If Windows asks which app
to use, choose Silverdaw. To update, close Silverdaw and run the newer
installer. Running the same version again offers **Repair** and **Remove**.
Neither option removes your projects or preferences.

---

## 3. Portable download (zip)

Download `Silverdaw-<version>.zip` from the [latest release][releases], extract
the entire archive to a folder you can write to and run `Silverdaw.exe`.
The executables inside the zip are digitally signed. Nothing is installed.

**Pros**

- No installation, no administrator rights.
- Runs from anywhere — a normal folder, an external drive, etc.
- Trivial to remove: just delete the extracted folder.

**Cons**

- No Start-menu entry, no `.silverdaw` file association, and no
  **Settings ▸ Apps** uninstall entry.
- No automatic updates — re-download a newer zip to update.

---

## Which should I choose?

- **Most people:** the **[Microsoft Store][store]** — it is the simplest
  and safest, with automatic updates.
- **Windows integration without the Store:** the **signed Windows installer**.
- **Just want to try it now, with no install:** the **portable zip**.

---

## Troubleshooting: recording is silent

Recording needs Windows to let Silverdaw use your microphone or input device.

If a take comes back silent or the input meter never moves, open **Settings ▸
Privacy & security ▸ Microphone** (on Windows 10, **Privacy ▸ Microphone**).
Enable microphone access for the device and for apps. If Windows lists
**Silverdaw** with its own switch, enable it. For the installer and portable
versions, enable microphone access for **desktop apps**; Silverdaw may not
have an individual switch.

Then reopen the Record Audio dialog. Windows can block an app here without
showing a prompt — Silverdaw records in a background audio engine that has no
window of its own, so there may be nothing on screen to click. A blocked input
opens normally and simply returns silence, which looks like a broken feature
rather than a permission problem.

---

## Troubleshooting: Silverdaw won't start

Silverdaw needs its background audio engine to run; if that fails to start you
may see a *"could not connect to the audio engine"* message. To make this easy to
diagnose, **every launch** writes a small diagnostics log — and a crash report if
the engine faults — to a fixed folder, whether or not diagnostic logging is turned
on in Preferences.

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

`startup.log` and `backend.log` are overwritten on each launch (they don't grow
over time). If you
report a startup problem, attaching them helps pin down the cause.

If Silverdaw does start but you hit a problem, turn on **Preferences ▸ Developer ▸
Write diagnostic logs**, **restart Silverdaw**, and reproduce the issue. Choose
**Help ▸ Send Diagnostic Logs…** to bundle the session logs and startup
diagnostics. Silverdaw shows the local zip in File Explorer and opens an email
draft; nothing is sent automatically. If zip creation fails, it keeps the
prepared folder for you to compress. Review the files, then attach the zip to
the draft or send it to **support@silverdaw.com**.

Diagnostic logging redacts Windows user-profile path prefixes, but that is not
complete anonymisation: project names, filenames and other diagnostic details
may still be identifying. Review a log bundle before sharing it.

[releases]: https://github.com/irarainey/silverdaw/releases/latest
[store]: https://apps.microsoft.com/detail/9N8T25L0462F
