# User Guide

This guide provides step-by-step instructions for using ACoRN.

---

## Prerequisites

**Please ensure the application is deployed before proceeding.** 

See the [Deployment Guide](./deploymentGuide.md) for deployment instructions. You also need an account: an administrator creates it in the Cognito console and you receive an email with a temporary password.

---

## Introduction

ACoRN helps program teams turn interview recordings into evidence. Field officers record community interviews, often offline, and upload them later. ACoRN transcribes each recording, translates it to English, removes personal details, finds the needs people describe, and writes one consolidated report for the whole program.

ACoRN is designed to let staff read many interviews in several languages without seeing names, contact details or other identifying information. Users can upload recordings into a program, follow each recording through processing, read the anonymized transcript, and open, download or generate reports.

### Key Features
- Upload many audio files at once into a program. A new program name creates the program.
- Speech to text in French, Spanish, Swahili, Arabic and Burmese, with the language detected automatically if you do not choose one. A second engine is used when the first is unsure.
- Automatic removal of names, contact details and other identifying information. Only anonymized text is shown in the app and used for reports.
- A consolidated, versioned report per program, written with AI, with charts, recommendations, quotes checked against the interviews, and a list of the recordings used. Reports can be filtered by location and upload date, and can focus on a topic you name.

---

## Getting Started

### Step 1: Sign in

Open the application URL given to you by your administrator. There is no sign-up page: accounts are created by an administrator.

- Sign in with your work email and the temporary password from the invitation email. The temporary password is valid for 7 days.
- On first sign-in you are asked to choose a new password. It needs at least 8 characters with upper-case and lower-case letters, a number and a symbol.
- Your name or email appears at the top right. Open it to sign out.
- The top bar has three sections: **Programs**, **Upload recordings** and **Reports**.

---

### Step 2: Choose or create a program

Open **Programs**. Each row is a program: the recordings uploaded under its name, from any number of locations. A row shows its locations, languages, recording dates, how many files are processed, and the state of its summary report (Waiting for files, Ready to generate, Ready).

There is no separate "create program" step. A program is created by the first upload that uses a new name. The same name, in any capitalization or spacing, always goes to the same program.

---

### Step 3: Upload recordings

Choose **Upload recordings** in the top bar, or **Upload audio** on a program page, which pre-selects that program.

1. **Choose files.** Drag audio files into the box or choose **Browse files**. MP3, WAV, M4A, AAC, OGG and FLAC are accepted, one conversation per file; long recordings are supported. Files that are not audio are marked "Can't upload" and skipped.
2. **Check details.**
   - **Program** (required): pick an existing program or type a new name.
   - **Location** (optional): applies to every file in this upload. Leave it blank and ACoRN detects the place from what is said in each recording.
   - **Language spoken**: leave it on "Detect automatically", or choose the language to help recognition.
   - **Notes** (optional): up to 2,000 characters.
   - **Interview date** (optional, per file in the table): cannot be in the future. The upload date is recorded automatically.
3. **Upload.** Choose **Upload N files**. Files upload one after another and processing starts for each as soon as it arrives.

Stay on the page until the progress bar finishes: the page tells the system when the whole upload is finished, which is what triggers the automatic report. A notification appears when all files are uploaded, with an **Open** button.

- A file can show **Uploaded · not started** if its processing did not begin (for example the connection dropped). Open it and choose **Start processing**.
- One summary report version is created when every recording of the upload has finished, not one per file.

---

### Step 4: Follow processing and read a transcript

Open a program to see its **Audio files**. Each file shows a status badge and four small progress bars (Transcribe, Translate, Anonymize, Report); the program page also shows the pipeline steps. The status refreshes by itself.

Open a file to see:
- **How this file was processed**: the steps, with details such as the language, how many identifiers were removed, and how many needs were found.
- **Transcript (anonymized)**: the English text. Removed personal details appear as dark labels such as `PERSON-1`. Use **Copy** or **Download** to take the text.
- **File details**: program, location, language, speech-recognition confidence (and whether the second engine was used), interview date, who uploaded it, and notes.

Status badges you may see: "Transcribing...", "Translating...", "Anonymizing...", "View transcript" (done), "Little detail · view" (done, but no needs were found), "Not started", and "Failed at <step>".

If a recording fails, the page says why. For example, the speech could not be transcribed reliably, or no speech was found. A recording that fails is not used in any report. Check the audio, choose the language, and upload it again.

---

### Step 5: Read the summary report

On a program page, scroll to **Summary reports**. **Latest consolidated report** is the newest report on every processed recording of the program. Choose **View consolidated report**.

The report page offers:
- **Full screen** to open it in a new tab, **Save as PDF** (opens the print dialog) and **Download (.md)** for an editable Markdown file.
- A **Version** drop-down to switch between versions of the same kind of report.
- **What this version includes**: the filters, the focus, and the exact recordings.

The report itself has an executive summary, background and method, key findings with charts, differences between locations, a conclusion, recommendations, and an annex listing the recordings used (cited in the text as R1, R2, ... with no internal IDs). Quotes are checked against the interviews and figures are checked against what was said. A final list, **Figures to check before sharing**, shows sentences containing a number that could not be found in any interview; check those against the recordings before sharing the report.

The **Reports** page lists reports across all programs. Filter by program and location, and choose whether to show only the latest version.

---

## Common Use Cases

### Use Case 1: Upload a new batch and get a report

A team returns from the field with 12 recordings.

**Steps:**
1. Choose **Upload recordings**, type the program name, optionally the location and language, and add the files.
2. Set each file's interview date if you know it, then choose **Upload 12 files** and wait for the progress bar to finish.
3. Open the program. When the last recording has finished, a new version of the consolidated report appears (it says "automatically"). Writing takes usually 1 to 5 minutes.

---

### Use Case 2: Generate a filtered or focused report

You need only some communities, a period, or a topic.

**Steps:**
1. On the program page, in **Generate a report**, choose one or more locations and an upload-date range (inclusive; leave empty for all).
2. Optionally type a topic in **Focus on**. For example `Food security`, or `All needs, with extra attention to water and agriculture`. You can also ask how often themes come up.
3. Check how many processed recordings match, then choose **Generate report**. The new version appears in **Version history** and opens when ready.

A focus that cannot be followed is named at the top of the report. For example: several programs, locations or dates typed in the focus (use the filters instead), another language, a length or format, personal information, or information from outside the interviews. The rest of the request is still followed.

---

## Tips and Best Practices

- **Use one exact program name per program.** Capitalization and spacing do not matter, but a typo creates a new program.
- **Choose the language when you know it.** It helps recognition, especially for noisy audio.
- **Set the interview date** on each file when you can. Report date filters use the upload date.
- **Keep the page open until the upload progress finishes.** Closing it early starts the files that were sent but skips the automatic report. You can still generate a report from the program page.
- **Check the "Figures to check before sharing" list** at the end of every report before you use it outside the team.

---

## Frequently Asked Questions (FAQ)

### Q: Who can see my recordings?
**A:** Every signed-in user can see all programs, anonymized transcripts and reports. Original audio and un-anonymized working files are not shown in the app and are deleted after 90 days.

### Q: Are names and contact details really removed?
**A:** Names, phone numbers, emails, addresses and other identifying details are replaced by labels, using several automatic checks. No automatic check is perfect, so the anonymized transcript shows how many identifiers were removed per check. A few transcripts are marked for review internally when a check could not run.

### Q: Which languages work?
**A:** French, Spanish, Swahili, Arabic and Burmese can be chosen, and English recordings pass straight through. Burmese recordings have not yet been successfully transcribed in testing, so treat them with caution.

### Q: Can I delete a recording or a program?
**A:** Not from the app. Ask your administrator.

### Q: Can reports cover more than one program?
**A:** No. A report covers one program at a time.

---

## Troubleshooting

### Issue: A recording says "Failed at transcribe" or "The speech could not be transcribed"
**Solution:** The audio was too quiet, too noisy, silent, or in a language the system could not recognize reliably. Check the audio, choose the language, and upload it again. Share the recording ID shown on the page with your administrator if it keeps failing.

### Issue: A file says "Uploaded · not started" or "Not started"
**Solution:** Open the file and choose **Start processing**.

### Issue: The report says "Writing..." for a long time, or "could not be generated"
**Solution:** Writing takes usually 1 to 5 minutes. If it fails, open the version and choose **Try again**; it is rebuilt with the same recordings, filters and focus.

### Issue: A recording's location says "Unknown location"
**Solution:** No place could be proven from the interview. Upload the files with a location typed in, so it applies to every file in the upload.

### Issue: Sign-in says the session expired
**Solution:** Sign in again. If your temporary password has expired (7 days), ask your administrator to create the account again.

---

## Getting Help

If you encounter issues not covered in this guide:

- Contact your ACoRN administrator (the person who created your account).
- Share the recording ID shown on a failed recording page.
- Open an issue in the project's GitHub repository.

---

## Next Steps

- Explore the [API Documentation](./APIDoc.md) for programmatic access
- Check the [Architecture Deep Dive](./architectureDeepDive.md) to understand how the system works
- See the [Modification Guide](./modificationGuide.md) if you want to customize the application
