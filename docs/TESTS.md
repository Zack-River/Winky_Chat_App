# Test results

Written by `scripts/step.mjs`. Do not edit.

100 tests, 0 failed. Checked up to step 5.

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
| P3-09 | Who hides "read" shows it to nobody, and sees nobody's | 1 | Passed |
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

## Step 4

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P4-01 | Both people read each other, and the server holds nothing readable | 1 | Passed |
| P4-02 | A new device can neither read nor write until its owner approves it | 1 | Passed |
| P4-03 | The recovery key approves a new device and opens the old messages | 1 | Passed |
| P4-04 | A wrong recovery key opens nothing, and a typing mistake is noticed before asking | 1 | Passed |
| P4-05 | An approved device lets a new one in when both show the same pictures | 1 | Passed |
| P4-06 | A device that the server invents gets no keys | 1 | Passed |
| P4-07 | A message locked just before a device came is refused, and locked again for it too | 1 | Passed |
| P4-08 | A signed-out device gets no more keys | 1 | Passed |
| P4-09 | When a contact becomes someone else, nothing is sent until I agree | 1 | Passed |
| P4-10 | A message that the server moves, copies or gives to somebody else is noticed | 1 | Passed |
| P4-11 | A one-time key is handed out once, and a fallback when they run out | 1 | Passed |
| P4-12 | Nobody asks for the keys of people they do not talk to, or sends them mail | 1 | Passed |
| P4-13 | A device keeps its keys for life, and speaks only for itself | 1 | Passed |
| P4-14 | An identity is replaced only with the password | 1 | Passed |
| P4-15 | Every change of devices starts a new round, and an old round is refused | 1 | Passed |
| P4-16 | The locked copy keeps the key that opens the most, and a new copy ends the old one | 1 | Passed |

## Step 5

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P5-01 | Messages written without a connection leave later, once, in the order they were written | 1 | Passed |
| P5-02 | When the answer gets lost, the message is sent again and still exists once | 1 | Passed |
| P5-03 | A device that was away gets all it missed, in order | 1 | Passed |
| P5-04 | My devices agree: what I send, read, pin and mute on one shows on the other | 1 | Passed |
| P5-05 | In a storm of cuts and lost answers, every device ends with the same messages in the same order | 1 | Passed |
| P5-06 | The app opens without a connection and shows all it had, with what still has to leave | 1 | Passed |
| P5-07 | After a long absence the newest page comes first, and older ones without a hole | 1 | Passed |
| P5-08 | A message that is not taken stays, says why, and can be sent again or dropped | 1 | Passed |
| P5-09 | What I read without a connection is told when it comes back | 1 | Passed |
| P5-10 | Search works on the device, and forgives hamzas, marks and half-typed words | 1 | Passed |
| P5-11 | A sudden stop never leaves a hole: what is noted as held is stored | 1 | Passed |
| P5-12 | A new device of somebody without a chat starts empty and ready | 1 | Passed |
