# Usability test: find an order's status within 30 seconds (US-CT-31)

## Goal

The test passes when **every participant (at least 3) finds the correct status of each given order within 30 seconds** (US-CT-31, requirement CT-26). It checks the control tower dashboard, which has a *Find an order* box at the top.

The timer starts when the facilitator finishes reading the task. It stops when the participant says the status out loud. A wrong status counts as a fail, however fast.

## Setup

Run the full system on one laptop: the control tower backend, the warehouse, the web shop, the API gateway and the control tower frontend (http://localhost:5176). Use a fresh seed for each test day.

1. Place **at least 10 orders** in the web shop, so the dashboard has a list long enough to search in. Send a few of them to print on the warehouse page, so the statuses differ.
2. Write down 3 order numbers for the tasks, each with its current status: one in the middle of the list, one with an open exception or a later status, and one more anywhere. Check each status on its order page just before the test.
3. Open the control tower dashboard in a fresh browser tab, scrolled to the top.

| Role | Who | Does |
| --- | --- | --- |
| Facilitator | A team member | Reads the script and tasks, gives no hints |
| Timekeeper | A second team member, or the facilitator | Times each task with a phone stopwatch, writes down the time and the answer |
| Participant | Someone who has not built or used the control tower, e.g. a student from another team | Does the tasks |

Each session takes about 10 minutes. Change the 3 order numbers between participants, so nobody hears the answers beforehand.

## Script

Read this to the participant before the first task:

> "You work in the control tower of GIFTS-4-U, a company that sells personalised gifts. Customers call to ask where their order is. I'll play a customer and give you an order number. Find the status of that order on this screen and say it out loud. We're testing the screen, not you. I can't help you during a task. Ready?"

Then read the three tasks one at a time. Start the stopwatch when you finish reading each task.

1. **Full number:** "Hi, my order number is ORD-2026-000___. What's the status of my order?"
2. **Last digits only:** "I only have the end of my order number, it ends in ___. Where is my order?"
3. **Problem order:** "My order ORD-2026-000___ seems late. What's going on with it?" (Use the order with an exception or later status; a correct answer names the status and the exception.)

Stop the stopwatch when the participant says the status. Write down the time in seconds and what they said, then go to the next task.

## Results

A task passes when the answer is correct **and** the time is 30 seconds or less. The story is done when every row says Pass; add rows for a 4th or 5th participant.

| Participant | Task | Order number given | Time (s) | Status they said | Result (Pass/Fail) |
| --- | --- | --- | --- | --- | --- |
| P1 | 1. Full number |  |  |  |  |
| P1 | 2. Last digits |  |  |  |  |
| P1 | 3. Problem order |  |  |  |  |
| P2 | 1. Full number |  |  |  |  |
| P2 | 2. Last digits |  |  |  |  |
| P2 | 3. Problem order |  |  |  |  |
| P3 | 1. Full number |  |  |  |  |
| P3 | 2. Last digits |  |  |  |  |
| P3 | 3. Problem order |  |  |  |  |

## Questions and findings

Ask each participant after the three tasks and note the answers:

1. Where did you look first to find the order?
2. Was anything unclear about the status or the exception you saw?
3. On a scale of 1 (very hard) to 5 (very easy), how easy was it to find an order's status?
4. What would make it faster?

| Participant | Answers to the questions | Problems seen during the tasks |
| --- | --- | --- |
| P1 |  |  |
| P2 |  |  |
| P3 |  |  |

**Conclusion:** _to fill in after the test, e.g. "All 3 participants found every status within 30 seconds (slowest: 14 s). US-CT-31 is met." Add any change made because of a finding._
