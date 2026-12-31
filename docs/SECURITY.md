# Security

This page says what Winky protects against, what a review of the code found, and what is still open.

**The review was made by the project itself, not by anyone independent.** It read the whole server, the engine in the browser and the setup, and asked of each part: what could a stranger, a member, a stolen device or a dishonest server do here? Each finding was fixed and got a test. That is worth something, but it is not an audit.

## Who could attack, and what stops them

| Who | What they could try | What stops them |
| --- | --- | --- |
| A stranger | Guess passwords or codes | Limits for each name, address and account, counted over all servers. Sign-in answers the same for a wrong name and a wrong password |
| A stranger | Write to someone who does not know them | They can only ask, with up to three messages, and the other accepts, refuses or blocks |
| Another website | Use a signed-in browser | A `SameSite=Strict` cookie that scripts cannot read, a check of where a live connection comes from, and no showing inside other pages |
| A member of a chat | Read what was written before they came or after they left | A new key for each change of members, and the server refuses messages of an old round |
| A member of a chat | Write as someone else, or change their message | Each device checks who locked a message, and that it belongs to this chat and this place in it |
| A stolen database | Read chats or sign in | Messages and files are locked. Passwords are hashed with scrypt, and sessions are kept only as hashes |
| A dishonest server | Add a device, swap a file, move a reaction, add someone to a chat of two | The app checks each one and refuses. The tests play this server |

## What the review found

| Finding | What happens now | Case |
| --- | --- | --- |
| Someone who was blocked went on seeing when the other was online, until they opened the app again | It ends at once, on every server | P11-09 |
| A device signed out in the moment it connected stayed connected | It is checked again after connecting, and every 45 seconds | P11-03 |
| A sign-in with the old password, already on its way, still opened a session after a change of password | The password is checked again with the account held | P11-10 |
| Starting with a passkey had no limit and used the server's memory | It has one | P11-11 |
| One address could leave endless names in the memory by trying to sign in | The address is counted first | P11-11 |
| Codes of the second step could be tried slowly, all day | Thirty a day for each account | P11-11 |
| Each of the many IPv6 addresses of one home counted alone | The whole range counts as one | P11-12 |
| One person could fill the disk, or the mailboxes of other devices | Both have a limit in bytes, counted before writing | P11-13 |
| A device unused for 90 days could not sign in any more, but messages were still locked for it | It is signed out for good | P11-14 |
| A member could make everyone in a chat change keys again and again | Only a real change does that, and it has a limit | P11-15 |
| Starting a call with the id of another call could close that call | The id is refused | P11-16 |
| Someone could take the name that a deleted account gets, and so stop that person from deleting theirs | Such names are reserved | P11-17 |
| A name could hold invisible signs, or signs that turn text around, and look like another | They are taken out. A name needs a visible letter | P11-18 |
| A text with one special sign made the server fail | It is refused | P11-18 |
| The time an answer took told whether an account has an email address | The server answers before it looks | P11-19 |
| A dishonest server could add a third person to a chat of two, and the app would lock messages for them too | The app remembers who the two are, and sends nothing to such a chat | P11-20 |
| A library used by the server had a known hole | It was replaced. `npm audit` finds nothing in what runs | |

## What is still open

- Whoever controls the server also sends the app to the browser, and could send another one. This is true of every encrypted chat in a browser.
- The server says who is in a **group**. A dishonest one could add a person. Everyone would see them in the list of members, but nothing stops the sending.
- A dishonest server can hold a message back, send it twice, change the order, or show an older version of an edited one. It cannot change what a message says.
- The server knows who writes to whom, and when. [How it works](HOW-IT-WORKS.md#what-the-server-can-see) lists all it sees.
- Many wrong passwords for one name lock that name for up to 15 minutes, also for its owner. A passkey still works then.
- A new password signs out every device, but passkeys stay. They can be removed in the settings.
- Usernames can be looked up, by design. The limit is 60 a minute.
- The encryption library is made by the Matrix project. How it is used here has not been reviewed by anyone independent.

## Telling me about a hole

Please do not open a public issue. Write to me through [zackriver.com](https://zackriver.com) instead.
