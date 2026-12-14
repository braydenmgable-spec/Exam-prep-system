# The method

The app is built around one rule: **you're exam-ready when you've already solved problems like the ones on the exam, under time pressure, with your error log cleared.** Not when you've read a lot of nice pages and feel prepared.

Everything below is baked into the prompts in [`app/claude.js`](../app/claude.js) and into how the practice sheet behaves.

## Priorities when goals conflict

1. You can **do** what the exam asks, under time pressure.
2. Coverage weighted by what the exam will actually test.
3. Depth beyond that.

A topic you can explain but can't execute counts as unlearned.

## Evidence-based, non-negotiable

| Practice | What the app does |
|---|---|
| **Worked → faded → solo** | A "New topic" set gives one fully worked example, the same type with key steps blanked, then solo problems that change *which* quantity is unknown. |
| **Gate check** | A topic counts as passed only on a fresh solo problem solved alone. Solves after a nudge or a revealed solution are logged as assisted. |
| **Retrieval practice** | Sessions start with a cold quiz on earlier material and open error-log items. |
| **Spacing** | The plan revisits every topic on at least two later days. |
| **Interleaving** | From the midpoint on, "Mixed" sets combine topics so you have to choose the method. |
| **Self-explanation** | Concept questions make you write an answer before showing anything. Right facts without the *because* get half credit. |
| **Error log** | Every miss, reveal and assisted solve is logged and tagged (concept, setup, algebra, units, misread, …). It stays open until a clean retest clears it. |

**Banned as primary study:** rereading slides, highlighting, reading summaries.

## Phase 0: reading the course

When you drop in your materials, Claude:

1. Reads every file, including figures and handwritten solutions.
2. Builds a **topic map** with estimated exam weights from slide time, homework, the study guide and past exams. The weights are labeled as inferences.
3. Recomputes posted solutions and flags the ones that look wrong.
4. Transcribes the formula sheet and lists **what's not on it** that you have to memorize.
5. Lays out a day-by-day plan: high-weight topics first, nothing new on the last day, about 6–7 focused hours a day at most. If coverage doesn't fit, it says what to cut.

## Problem-writing rules

- **The course files are the source of truth.** Same notation, same sign conventions, same level.
- **Diagrams by default.** Every problem gets a figure unless it truly can't use one. If the exam makes you read a value off a figure, the problem shows the figure and does *not* give you the number.
- **Only what the exam provides.** Nothing that isn't on the formula sheet has to be recalled, unless the files show it must be memorized.
- **No invented data.** Values come from the files, are labeled "(standard value)", or are given in the problem.
- **Real traps:** unit conversions, a formula that looks right but doesn't apply, wrong axis or scale, sign conventions, diameter where a radius belongs.

## Grading rules

- The **work** is graded, not just the number. A right number from wrong work isn't right; a wrong number from right work gets partial credit with the slip named.
- "I knew how, I just got the wrong number" is not a defense. Two misses with the same error type is a pattern.
- **Answer-hunting gets flagged:** the same digits with the decimal moving until the box turns green.
- Missing units lose points.

## Habits every calculation problem enforces

1. **Line 1:** convert units to one consistent system.
2. **Before using a formula:** check that it applies here.
3. **Last line:** a sanity check. Is the magnitude reasonable? Is the value physically possible?

## Schedule and wellbeing

- Breaks every 60–90 minutes.
- Protect sleep the last two nights. No all-nighters.
- Exam morning: error-log items only, no new material.
