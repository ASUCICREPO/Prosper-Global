# ACoRN Pipeline — User Story Generation Plan

## Story Development Approach

Based on the requirements analysis (FR-01 through FR-07, NFR-01 through NFR-06), this plan uses a **User Journey-Based** approach organized around the three primary personas and their end-to-end workflows through the ACoRN pipeline.

---

## Clarifying Questions

Please answer the following questions by filling in your choice after each `[Answer]:` tag.

### Question 1
What types of users will interact with the ACoRN system?

A) Field interviewers (upload audio), analysts/responders (view reports), system administrators (manage pipeline)
B) Only analysts/responders who both upload AND view reports (single user type)
C) Field interviewers and analysts only (no separate admin role — analysts have admin capabilities)
D) Other (please describe after [Answer]: tag below)

[Answer]: C

### Question 2
How should story granularity be handled for the stub implementation phase?

A) Coarse-grained — one story per major pipeline stage (Upload, Transcribe, Translate, Redact, Extract, Aggregate, Report)
B) Fine-grained — break each pipeline stage into multiple stories (e.g., separate stories for "upload audio file", "validate metadata", "display upload progress")
C) Mixed — fine-grained for frontend-facing features (upload, dashboard, reports), coarse-grained for backend pipeline stages
D) Other (please describe after [Answer]: tag below)

[Answer]: A

### Question 3
For acceptance criteria format, what level of detail is needed?

A) Given/When/Then BDD format (detailed, testable scenarios)
B) Simple checklist of conditions that must be true
C) Both — BDD for user-facing stories, checklists for backend/infrastructure stories
D) Other (please describe after [Answer]: tag below)

[Answer]: B

### Question 4
Should user stories cover the deployment pipeline (deploy.sh, CodeBuild) and infrastructure setup, or only the application features?

A) Application features only — deployment is infrastructure work, not user stories
B) Include deployment stories — "As a developer, I want to deploy with one command..."
C) Include a single epic for DevOps/deployment with a few high-level stories
D) Other (please describe after [Answer]: tag below)

[Answer]: 

### Question 5
For the dashboard pipeline status tracking, what should the user experience look like?

A) Simple status list — each upload shows a row with stage indicators (pending/in-progress/complete/failed)
B) Detailed timeline — expandable view showing each stage with timestamps, duration, and output preview
C) Kanban-style board — uploads move across columns representing pipeline stages
D) Other (please describe after [Answer]: tag below)

[Answer]: 

### Question 6
Should the report viewing include any interactive features, or just display/download?

A) Display only — view HTML report in browser, download as PDF
B) Interactive — filter by location, time period, need category; compare reports across locations
C) Both — start with display/download for this phase, plan for interactive features later
D) Other (please describe after [Answer]: tag below)

[Answer]: 

---

## Story Generation Plan (execute after questions are answered)

### Phase 1: Persona Definition
- [ ] Define Field Interviewer persona (characteristics, goals, pain points)
- [ ] Define Analyst/Responder persona (characteristics, goals, pain points)
- [ ] Define System Administrator persona (characteristics, goals, pain points)
- [ ] Map personas to system features
- [ ] Save to `aidlc-docs/inception/user-stories/personas.md`

### Phase 2: Epic Definition
- [ ] Define Upload & Ingest epic (audio upload, validation, metadata)
- [ ] Define Pipeline Processing epic (transcribe, translate, redact, extract, aggregate)
- [ ] Define Reporting & Analysis epic (report generation, viewing, download)
- [ ] Define Authentication & Access epic (Cognito sign-up/sign-in, roles)
- [ ] Define Dashboard & Monitoring epic (pipeline status, upload history)
- [ ] Define DevOps & Deployment epic (if selected by user)

### Phase 3: Story Generation
- [ ] Generate stories for Upload & Ingest epic with acceptance criteria
- [ ] Generate stories for Pipeline Processing epic with acceptance criteria
- [ ] Generate stories for Reporting & Analysis epic with acceptance criteria
- [ ] Generate stories for Authentication & Access epic with acceptance criteria
- [ ] Generate stories for Dashboard & Monitoring epic with acceptance criteria
- [ ] Generate stories for DevOps & Deployment epic (if selected)
- [ ] Ensure all stories meet INVEST criteria
- [ ] Map stories to personas
- [ ] Save to `aidlc-docs/inception/user-stories/stories.md`

### Phase 4: Validation
- [ ] Verify all functional requirements (FR-01 through FR-07) are covered by at least one story
- [ ] Verify acceptance criteria are testable
- [ ] Verify story independence (no circular dependencies)
- [ ] Cross-reference stories with personas
