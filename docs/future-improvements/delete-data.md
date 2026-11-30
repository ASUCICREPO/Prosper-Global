# Future Improvement: Delete Recordings, Reports and Programs

**Status:** Not built.
**Priority:** High.

## Summary

Let an authorised user delete a recording, a report version or a whole program from the web
app. People who gave an interview may ask for it to be withdrawn, and a mistaken upload (wrong
file or wrong program) should be easy to remove.

## Today

There is no delete option in the app. Original audio, working files and the record of personal details
removed during anonymization are removed automatically after 90 days; anonymized transcripts,
analysis notes and reports are kept until someone deletes them in the AWS console.

## What it would take

- A delete action on the recording, report and program pages, with a confirmation that says
  what will be removed, available only to admins.
- Removing every stored copy: audio, transcripts, analysis notes, the anonymization record and
  any earlier file versions.
- A decision with the client on reports: write a new version without the deleted recording, or
  also delete the versions that quoted it.
- A record of who deleted what and when, without the deleted content.
