# Future Improvements

Features that were **considered and deferred** before handoff, documented so the Prosper Global
team can pick them up when they become priorities. None of these change how ACoRN works today
unless noted as already implemented.

## Delete Recordings, Reports and Programs

**Status:** Not yet implemented.

Let an authorised user delete a recording, a report version or a whole program from the web app. People who gave an interview may ask for it to be withdrawn, and a mistaken upload (wrong file or wrong program) should be easy to remove. Today there is no delete option in the app: original audio and working files expire automatically after 90 days, but anonymized transcripts, analysis notes and reports are kept until someone deletes them in the AWS console. This would require a delete action on the recording, report and program pages (admin-only, with confirmation), removal of every stored copy of the data, a decision on how deletion affects existing report versions, and a record of who deleted what and when.

## Authorised Access to Original Transcripts

**Status:** Not yet implemented.

Let a small, approved group of staff read the original transcript of a recording (the source-language text and the English translation before personal details were removed), to check a translation, confirm an anonymization, or follow up on an urgent case. Today the app shows only anonymized transcripts; the UI notes that originals are restricted to data protection reviewers, but no such reviewer view exists yet, and originals can only be reached in the AWS console. This would require a "View original" option shown only to approved users, multi-factor sign-in for those users, a recorded reason and audit trail for each view, and a decision on how long originals are retained. It depends on having roles and per-program access in place first.

## Roles and Per-Program Access

**Status:** Not yet implemented.

Add roles (for example admin, program lead and field officer) and limit each user to the programs they work on. Today users are invited individually (no open sign-up) but every signed-in user can see and upload to every program; there is no Cognito group or role-based logic in the backend. This would require roles assigned by an admin, a membership list per program, users seeing only their own programs/recordings/reports, and actions limited by role (e.g. field officers upload, program leads generate reports, admins delete data and approve access to original transcripts).

## Email When a Report Is Ready

**Status:** Not yet implemented.

Email the program team when a new report version is ready, or when a recording can't be processed, so they don't have to keep the site open while an upload is processed. Today no notification email is sent; the notifier Lambda has no SES permissions configured, and the only email in use is Cognito's default user-invitation email. This would require an email sender set up in Amazon SES, a choice of recipients (uploader, program members, or a fixed list), emails that link to the report page without including interview content, and a per-user opt-out.

## More Interview Languages

**Status:** Partially implemented — five languages are supported today.

Add more of the languages and dialects that program interviews are conducted in, for example more Arabic dialects, Amharic, Tigrinya or Somali. Today the upload form offers French, Spanish, Swahili, Arabic and Burmese (`frontend/lib/constants/pipeline.ts`); recordings in other languages rely on automatic language detection and, if needed, the Whisper backup. Adding a language requires confirming it's supported for transcription and translation, adding it to the upload form, and testing it with real recordings before relying on it.
