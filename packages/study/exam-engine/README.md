# Exam Engine

`@deepseek-ai/dsh-exam-engine` stores learning progress through the shared JSON storage domain at `storages/exam_engine`. Each record is keyed by the owning `WorkspaceId`; Remote commands accept a `SessionId` only, resolve its current Workspace on the Host, and require both Workspace and Session access. A browser cannot choose another Workspace's key or path.

The service keeps XP, daily streak, five daily hearts, Workspace flashcards, and imported exam packs. Flashcard reviews use bounded `Again` / `Hard` / `Good` intervals. Tutors can propose a flashcard in a native action card; saving requires the learner's explicit action.

## Exam pack JSON

`exam.schema.json` is the import/export schema. A pack has an `id`, `title`, `language` (`tr` or `en`), `mode` (`exam` or `class`), total and per-question time limits, and multiple-choice questions with stable ids, section names, choices, an answer index, and optional explanation. The importer also rejects repeated question ids and any answer index that points past the available choices. Packs are capped at 200 questions, eight choices per question, and the Host revalidates every imported pack before it is stored.

Two small offline packs ship with the Practice UI: a Turkish YKS/TYT mini set and an English IELTS mini set. `Language Class` runs any pack as an untimed-total practice drill while preserving per-question timers, XP, and hearts. `Ask Why` submits the full question, choices, learner answer, and correct answer to the current Session's Study Stage tutor.
