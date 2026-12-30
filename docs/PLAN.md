# Plan and test cases

Each step has its cases written first. The next step begins only when every case up to it has a passing test.
`sh scripts/check.sh <step>` checks that, and writes [TESTS.md](TESTS.md).

## Step 1: base

- P1-01 Health says what works, and names what does not
- P1-02 Errors have one shape and never show the inside of the server
- P1-03 An endpoint that does not say who may use it stops the start
- P1-04 Another website cannot send anything here
- P1-05 Answers are never kept on the way, and pages cannot be framed
- P1-06 The typed model matches the real tables
- P1-07 The database itself refuses what must never happen
- P1-08 Frequent queries use an index

## Step 2: accounts and devices

- P2-01 Joining needs only a username, a name and a password, and signs the device in
- P2-02 Joining refuses and says which field
- P2-03 A wrong name and a wrong password get the same answer, in about the same time
- P2-04 Guessing is stopped after five tries, without locking the owner out elsewhere
- P2-05 The database holds no password and no session that could be used
- P2-06 A device can be signed out from another one, at once, but never another person's
- P2-07 A new password signs the other devices out, and the old one stops working
- P2-08 With two-step sign-in, the password alone opens nothing
- P2-09 Each code works once, and so does each backup code
- P2-10 Codes cannot be guessed
- P2-11 A passkey signs in without a password, only on this website, and its proof works once
- P2-12 An email counts only after its link is opened, and only for its owner
- P2-13 A forgotten password is replaced once with the link, and every device is signed out
- P2-14 Settings can be changed, but never the role
- P2-15 A deleted account keeps nothing personal, and its name is free again
- P2-16 A suspended account is told why, and its open devices stop at once
- P2-17 A device that is not used for 90 days is signed out by itself

## Step 3: contacts and one-to-one chat

- P3-01 A person is found by the whole username only
- P3-02 Two people have one chat, even when both open it at the same moment
- P3-03 200 messages sent at the same moment get the numbers 1 to 200, each once
- P3-04 The same message sent ten times is stored once and gets one answer
- P3-05 A message arrives at once on every open device, and only there
- P3-06 An outsider cannot read, write, mark, or learn that a chat exists
- P3-07 What is not locked is refused, so no readable message can be stored
- P3-08 Marks move forward only, and never past the last message
- P3-09 Who hides "read" shows it to nobody, and sees nobody's
- P3-10 A stranger's chat waits for an answer: three messages, and no sign of being read
- P3-11 A refused chat takes no more messages, until the one who refused opens it
- P3-12 A blocked person can neither write nor open a chat, and neither can I
- P3-13 My link makes both of us contacts, and a new link ends the old one
- P3-14 Last seen follows its owner's rule
- P3-15 "typing" reaches the other person, and an outsider cannot fake it
- P3-16 A signed-out device loses its open connection at once, and another website gets none
- P3-17 Clearing, pinning and archiving are for me only
- P3-18 A reply points only to a message I can see
- P3-19 After an account is deleted, the other person keeps the chat and cannot write to nobody
- P3-20 Flooding is stopped
