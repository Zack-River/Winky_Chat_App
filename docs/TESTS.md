# Test results

Written by `scripts/step.mjs`. Do not edit.

72 tests, 1 failed. Checked up to step 3.

## Step 1

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P1-01 | Health says what works, and names what does not | 1 | Passed |
| P1-02 | Errors have one shape and never show the inside of the server | 1 | Passed |
| P1-03 | An endpoint that does not say who may use it stops the start | 1 | Passed |
| P1-04 | Another website cannot send anything here | 1 | Passed |
| P1-05 | Answers are never kept on the way, and pages cannot be framed | 1 | Passed |
| P1-06 | The typed model matches the real tables | 1 | Passed |
| P1-07 | The database itself refuses what must never happen | 16 | Passed |
| P1-08 | Frequent queries use an index | 7 | Passed |

## Step 2

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P2-01 | Joining needs only a username, a name and a password, and signs the device in | 1 | Passed |
| P2-02 | Joining refuses and says which field | 7 | Passed |
| P2-03 | A wrong name and a wrong password get the same answer, in about the same time | 1 | Passed |
| P2-04 | Guessing is stopped after five tries, without locking the owner out elsewhere | 1 | Passed |
| P2-05 | The database holds no password and no session that could be used | 1 | Passed |
| P2-06 | A device can be signed out from another one, at once, but never another person's | 1 | Passed |
| P2-07 | A new password signs the other devices out, and the old one stops working | 1 | Passed |
| P2-08 | With two-step sign-in, the password alone opens nothing | 1 | Passed |
| P2-09 | Each code works once, and so does each backup code | 1 | Passed |
| P2-10 | Codes cannot be guessed | 1 | Passed |
| P2-11 | A passkey signs in without a password, only on this website, and its proof works once | 1 | Passed |
| P2-12 | An email counts only after its link is opened, and only for its owner | 1 | Passed |
| P2-13 | A forgotten password is replaced once with the link, and every device is signed out | 1 | Passed |
| P2-14 | Settings can be changed, but never the role | 1 | Passed |
| P2-15 | A deleted account keeps nothing personal, and its name is free again | 1 | Passed |
| P2-16 | A suspended account is told why, and its open devices stop at once | 1 | Passed |
| P2-17 | A device that is not used for 90 days is signed out by itself | 1 | Passed |

## Step 3

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P3-01 | A person is found by the whole username only | 1 | Passed |
| P3-02 | Two people have one chat, even when both open it at the same moment | 1 | Passed |
| P3-03 | 200 messages sent at the same moment get the numbers 1 to 200, each once | 1 | Passed |
| P3-04 | The same message sent ten times is stored once and gets one answer | 1 | Passed |
| P3-05 | A message arrives at once on every open device, and only there | 1 | Passed |
| P3-06 | An outsider cannot read, write, mark, or learn that a chat exists | 1 | Passed |
| P3-07 | What is not locked is refused, so no readable message can be stored | 1 | Passed |
| P3-08 | Marks move forward only, and never past the last message | 1 | Passed |
| P3-09 | Who hides "read" shows it to nobody, and sees nobody's | 1 | Not yet |
| P3-10 | A stranger's chat waits for an answer: three messages, and no sign of being read | 1 | Passed |
| P3-11 | A refused chat takes no more messages, until the one who refused opens it | 1 | Passed |
| P3-12 | A blocked person can neither write nor open a chat, and neither can I | 1 | Passed |
| P3-13 | My link makes both of us contacts, and a new link ends the old one | 1 | Passed |
| P3-14 | Last seen follows its owner's rule | 1 | Passed |
| P3-15 | "typing" reaches the other person, and an outsider cannot fake it | 1 | Passed |
| P3-16 | A signed-out device loses its open connection at once, and another website gets none | 1 | Passed |
| P3-17 | Clearing, pinning and archiving are for me only | 1 | Passed |
| P3-18 | A reply points only to a message I can see | 1 | Passed |
| P3-19 | After an account is deleted, the other person keeps the chat and cannot write to nobody | 1 | Passed |
| P3-20 | Flooding is stopped | 1 | Passed |
