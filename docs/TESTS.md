# Test results

Written by `scripts/step.mjs`. Do not edit.

282 tests, 0 failed. Checked up to step 11.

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
| P1-08 | Frequent queries use an index | 9 | Passed |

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
| P5-13 | An answer that is older than the news takes no read mark back | 1 | Passed |

## Step 6

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P6-01 | A group is made with its people, and those who do not allow it are named | 1 | Passed |
| P6-02 | Someone new reads from there on, and nothing before | 1 | Passed |
| P6-03 | Someone taken out reads nothing after, hears nothing, and cannot write | 1 | Passed |
| P6-04 | Every change of members starts a new round, so a message locked for the old ones is refused | 1 | Passed |
| P6-05 | Only admins change the group, and only the owner changes admins | 1 | Passed |
| P6-06 | A group always has one owner, also when owners leave or delete their account | 1 | Passed |
| P6-07 | A link lets people in until it is used up, over, or replaced | 1 | Passed |
| P6-08 | When joining needs approval, or someone was taken out before, an admin decides | 1 | Passed |
| P6-09 | When only admins may write, a member can only read | 1 | Passed |
| P6-10 | Members coming, going and writing at the same moment never disagree about who read what | 1 | Passed |
| P6-11 | A poll counts one vote for each person and choice, and it can be changed | 1 | Passed |
| P6-12 | Everyone in a group reads everyone | 1 | Passed |
| P6-13 | With the server on their side, someone new still cannot open what came before | 1 | Passed |
| P6-14 | With the server on their side, someone taken out still cannot open what came after | 1 | Passed |
| P6-15 | A message written while the members change reaches exactly those who are in it | 1 | Passed |
| P6-16 | A poll shows its question and votes to members, and the server never sees the question | 1 | Passed |

## Step 7

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P7-01 | Only the writer edits, within an hour, and the other side hears it | 1 | Passed |
| P7-02 | A message deleted for everyone leaves nothing behind but its place | 1 | Passed |
| P7-03 | Each person has one locked reaction, which can be changed and taken back | 1 | Passed |
| P7-04 | A device that was away hears each changed message once, and only what it may see | 1 | Passed |
| P7-05 | A star is mine alone, on all my devices | 1 | Passed |
| P7-06 | A locked file reaches only those who may read its message | 1 | Passed |
| P7-07 | A forwarded file lives on when the first message is deleted | 1 | Passed |
| P7-08 | Messages disappear on time, with their files, for both sides | 1 | Passed |
| P7-09 | A photo is a real picture, and follows its owner's rule | 1 | Passed |
| P7-10 | Pins are for everyone in the chat, ten at most | 1 | Passed |
| P7-11 | An edit, a reaction and a deletion show on the other side, also after being away | 1 | Passed |
| P7-12 | A reaction or edit that the server gives to somebody else or another message is not shown | 1 | Passed |
| P7-13 | A file arrives whole, was locked on the way, and stays on the device | 1 | Passed |
| P7-14 | A file sent without a connection leaves later, and a changed one is refused | 1 | Passed |
| P7-15 | Forwarding sends the words and the file to another chat, without saying who wrote them | 1 | Passed |
| P7-16 | A message whose time is over goes from the device by itself | 1 | Passed |
| P7-17 | A star shows on my other device | 1 | Passed |
| P7-18 | A person joins, is told what is wrong with a choice, and comes back by signing in | 1 | Passed |
| P7-19 | Two people meet by a link, and see when a message was sent and read | 1 | Passed |
| P7-20 | A stranger can only ask, until they are accepted | 1 | Passed |
| P7-21 | Without the internet the app opens, keeps what is written, and sends it by itself later | 1 | Passed |
| P7-22 | Answers, edits, reactions, stars, pins and deletions work from the menu, on a computer and a phone | 1 | Passed |
| P7-23 | What someone writes is only ever text | 1 | Passed |
| P7-24 | A draft waits for me, and a message that is only "lol" becomes an emoji | 1 | Passed |
| P7-25 | Search forgives Arabic spelling and opens an old message | 1 | Passed |
| P7-26 | A code or link that is over says so | 1 | Passed |
| P7-27 | Pictures and papers arrive and open | 1 | Passed |
| P7-28 | A voice note is recorded, sent and played | 1 | Passed |
| P7-29 | A group is made, asks a question, is joined by a link, and lets someone go | 1 | Passed |
| P7-30 | A new device is let in by comparing pictures, and then reads the old messages | 1 | Passed |
| P7-31 | A recovery key opens everything when no device is left, and a wrong one does not | 1 | Passed |
| P7-32 | Only one tab holds the keys, and another can take over | 1 | Passed |
| P7-33 | Everything in a chat works with the keyboard alone | 1 | Passed |
| P7-34 | The second step is turned on, asked for, and passed with a backup code | 1 | Passed |
| P7-35 | A passkey is added and signs in without a password | 1 | Passed |
| P7-36 | A forgotten password is changed through a confirmed email | 1 | Passed |
| P7-37 | Blocking, reporting and clearing work from the side of a chat | 1 | Passed |
| P7-38 | A message is forwarded to another chat | 1 | Passed |
| P7-39 | Every screen fits and can be read: ${name} | 6 | Passed |
| P7-40 | Turning a phone, or opening the keyboard, keeps the newest message in sight | 1 | Passed |
| P7-41 | A page that closes in the middle of receiving a key still reads the message later | 1 | Passed |

## Step 8

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P8-01 | A call rings on every device of the others, and joining gives a pass for that one call | 1 | Passed |
| P8-02 | Whoever cannot write to someone cannot call them either | 1 | Passed |
| P8-03 | Two people who call each other at the same moment land in one call | 1 | Passed |
| P8-04 | A call that nobody answers ends by itself, and only the others see it as missed | 1 | Passed |
| P8-05 | Refusing ends a call of two, and in a group it only stops my own ringing | 1 | Passed |
| P8-06 | The chat says how a call ended and how long it was | 1 | Passed |
| P8-07 | Answering on another device moves the call there | 1 | Passed |
| P8-08 | A group call goes on until the last person leaves, and has a limit | 1 | Passed |
| P8-09 | Whoever is taken out of the group, or signed out, is out of the call too | 1 | Passed |
| P8-10 | A device that disappears leaves the call, and only the real call server can say so | 1 | Passed |
| P8-11 | The call's key is stored locked, and when members change exactly one new key wins | 1 | Passed |
| P8-12 | Without a call server the rest works, and calling says why it cannot | 1 | Passed |
| P8-13 | Everyone in a call opens the same key, and a key from another call is refused | 1 | Passed |
| P8-14 | After someone is taken out, the others get a new key that this person cannot open | 1 | Passed |
| P8-15 | Two people talk, mute, and hang up, and both chats show the call | 1 | Passed |
| P8-16 | Video and a shared screen arrive on the other side | 1 | Passed |
| P8-17 | Three people in a group call: one joins late from the chat, and one is taken out | 1 | Passed |
| P8-18 | Whoever has a pass but no key gets only noise from the call server | 1 | Passed |
| P8-19 | A cut connection comes back into the same call | 1 | Passed |
| P8-20 | During a call I can read and write, and come back to it | 1 | Passed |
| P8-21 | A missed call shows in the chat, and one press calls back | 1 | Passed |
| P8-22 | Every call screen fits and can be read | 6 | Passed |
| P8-23 | Hanging up ends a call of two, even when the news of it was faster | 1 | Passed |

## Step 9

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P9-01 | A message written for later leaves at its time, once, and is a message like any other | 4 | Passed |
| P9-02 | It leaves while every device of its writer is off | 1 | Passed |
| P9-03 | It can be changed or taken back until it leaves, on any device of mine: it is sent or gone, never both | 4 | Passed |
| P9-04 | A device that came after it was written reads it too, because it was locked again | 1 | Passed |
| P9-05 | When no device was there to lock it again, it is not sent, and its writer is told and decides | 3 | Passed |
| P9-06 | Whoever may not write at that time does not, and a deleted account leaves nothing | 1 | Passed |
| P9-07 | Two servers at once send each message once, and in order | 1 | Passed |
| P9-08 | A message sent later does not mark as read what its writer has not seen | 1 | Passed |
| P9-09 | A notification says who wrote and where, never what, and only that browser opens it | 2 | Passed |
| P9-10 | Nobody is told who reads it at once, wrote it, muted the chat, or left | 1 | Passed |
| P9-11 | A call rings as a notification, and a missed one says so | 1 | Passed |
| P9-12 | A browser that is gone is forgotten, and a passing trouble is tried again | 1 | Passed |
| P9-13 | The server calls the push services of browsers, and no other address | 1 | Passed |
| P9-14 | A device that signed out gets nothing, and one browser never gets the news of two people | 1 | Passed |
| P9-15 | A message is planned from the chat, changed, sent now and taken back, on a computer and a phone | 2 | Passed |
| P9-16 | Notifications are turned on and off for this device, and signing out ends them | 1 | Passed |
| P9-17 | A notification shows who wrote, opens the chat, and goes once it is read | 1 | Passed |
| P9-18 | The new screens fit and can be read | 6 | Passed |
| P9-19 | A promise on a message is seen by everyone in the chat until it is done | 3 | Passed |
| P9-20 | Only whoever promised moves, ends or takes it back, and a message has one promise at a time | 2 | Passed |
| P9-21 | A promise in the past, beyond a year, on a poll, or on a message that disappears first is refused | 1 | Passed |
| P9-22 | The list holds what is open in my chats, the next first, and nothing I may not see | 1 | Passed |
| P9-23 | Whoever promised is reminded once at the time, in a muted chat too, and nobody else is | 1 | Passed |
| P9-24 | A device that was away, or never held the message, knows what is promised | 2 | Passed |
| P9-25 | What a message said leaves the list of promises with the message | 1 | Passed |
| P9-26 | A promise is made, moved, kept and taken back, and both sides see it, on a computer and a phone | 2 | Passed |
| P9-27 | The chat list counts every promise, says which is late, and leads to its message | 1 | Passed |
| P9-28 | The screens of promises fit and can be read | 6 | Passed |

## Step 10

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P10-01 | Every screen fits every size, from a folded phone to a wide desk screen, upright and on its side | 2 | Passed |
| P10-02 | A chat on a phone on its side still shows its messages and its writing line | 1 | Passed |
| P10-03 | Everything in a chat works with only a keyboard, on a computer and a phone | 2 | Passed |
| P10-04 | The app can be installed, and its bar has the colour of the look | 1 | Passed |
| P10-05 | Every text is there in Arabic, with the same blanks to fill | 1 | Passed |
| P10-06 | What the chat says about someone in Arabic fits a woman and a man | 1 | Passed |
| P10-07 | A new device is let in, and reads the old messages, when both say yes in the same moment | 1 | Passed |
| P10-08 | Locking a waiting message again never puts old words over new ones | 2 | Passed |

## Step 11

| Case | What must be true | Tests | Result |
| --- | --- | --- | --- |
| P11-01 | News reach everyone in a chat, whichever server each of them is on | 1 | Passed |
| P11-02 | Signing out through one server closes the connection on another | 1 | Passed |
| P11-03 | A signed-out device whose connection was missed is closed within a minute | 2 | Passed |
| P11-04 | Online and last seen are right when one person's devices are on two servers | 1 | Passed |
| P11-05 | Limits count over all servers together | 1 | Passed |
| P11-06 | A server that stops says goodbye, and its devices go on with another | 1 | Passed |
| P11-07 | A call starts through one server, is taken through another, and ends for both | 1 | Passed |
| P11-08 | Sixty devices on two servers write at once: every message arrives once, and in one order | 1 | Passed |
| P11-09 | Whoever is blocked, or is no contact any more, stops seeing who is online and who types | 2 | Passed |
| P11-10 | A sign-in with the old password opens nothing once the password has changed, also halfway | 2 | Passed |
| P11-11 | Nobody can fill the server's memory or lock others out by asking to sign in | 2 | Passed |
| P11-12 | A home network counts as one address, also with IPv6 | 1 | Passed |
| P11-13 | One person cannot fill the disk or the mailboxes of others | 2 | Passed |
| P11-14 | A device that nobody used for 90 days gets no more keys, and its mail is gone | 1 | Passed |
| P11-15 | Vouching again for the same device changes nothing for others | 1 | Passed |
| P11-16 | The id of another call neither opens nor closes that call | 1 | Passed |
| P11-17 | Nobody can take the name that a deleted account will get | 1 | Passed |
| P11-18 | A name cannot hide signs in it, and no text breaks the server | 1 | Passed |
| P11-19 | Asking for a new password answers before it looks, and one person gets few of these emails | 1 | Passed |
| P11-20 | A dishonest server cannot slip somebody into a chat of two | 1 | Passed |
