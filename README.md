# Group 4 Study Hub

An offline-first study app for TNPSC Group 4, built around your own downloaded videos and PDFs. It runs on your computer with Python only (no installs).

## Start
1. Install Python 3 (tick "Add Python to PATH").
2. Edit `config.json`: `videos_dir` = folder with your videos, `library_dir` = folder with your study PDFs (you can also change the PDF folder inside the app: Study library > Change folder).
3. Double-click one of:
   - `Start-Local-App.bat` plays your downloaded videos offline
   - `Start-Online-App.bat` / `StudyHub-online.bat` plays from YouTube links
   - `Start-Phone-Access.bat` use it from a phone on the same Wi-Fi (PIN protected)

## What is inside
- **Today**: one start page with the next lesson and today's checklist
- **Video courses** with local playback, progress sync and timers
- **Practice tests**: questions read from your test PDFs (answers = yellow highlight), unit / part / full 200-question mock, weak-topic training
- **Study library**: your PDF folder arranged unit-wise, with a PDF editor (highlight, pen, text)
- **Daily plan**, **Syllabus**, **My resources**, **Saved & notes**
- `tracker/Group4 Study Tracker.xlsx`: 4 hours/day Excel plan with progress charts

Your progress, question bank and uploads stay on your computer (they are in `.gitignore`).

## CTS version (branch `cts-hub`)
Same look as the Group 4 Study Hub, with the 117-day TNPSC Combined Technical Services plan from 7 Dec 2026 (4 h/day).
Home and CTS plan follow `tracker/CTS Study Tracker.xlsx`; Electrical sessions open the Technical PDFs by unit.
Set `library_dir` in `config.json` to your Technical folder. `main` keeps the original Group 4 app.
