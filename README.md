# Winky

A messenger for people who do not want to give out their phone number. Chats are locked on the sender's device and opened on the receiver's, so the server only carries them. It works without the internet, in Arabic and English.

![Winky on a computer](docs/pictures/computer.png)
![Winky on a phone, in English and Arabic](docs/pictures/phones.png)

This is a personal project. The people in the pictures are invented, and there is no public server yet.

## What it does

- **No number, no email.** A username, a name and a password are enough. People find each other by the full username, a link or a QR code. Someone new can only ask, and you accept, refuse or block.
- **Locked chats.** One-to-one and group chats are end-to-end encrypted: text, pictures, files, voice notes, polls and reactions.
- **Several devices.** A new device is let in by comparing seven pictures on both, or with a recovery key. Then it reads the old chats too.
- **Works offline.** The app opens, searches and writes without a connection. What you wrote leaves by itself later, once and in order.
- **Groups up to 256 people**, with admins, invite links, approval for new people, and polls.
- **Calls:** voice, video and a shared screen, for two people or a group of up to 16. The sound and pictures are encrypted on the devices. A missed call stays in the chat, and one press calls back.
- **Messages sent later.** Pick a day and a time, and the message leaves then, even if your devices are off. Until it leaves you can change it, send it now or delete it.
- **Promises.** Mark a message "I will do it by Thursday". Everyone in the chat sees it until it is done, all of them are in one list, and Winky reminds you at that time.
- **Notifications** for messages, calls and your promises while Winky is closed. They say who wrote, never what.
- **The rest of a chat:** answers, edits, reactions, forwarding, pins, stars, disappearing messages, sent, delivered and read marks, and the wink.

## The hard parts

- **Members change while someone writes.** Every message names the key round it was written for. The server refuses one from an older round, and the device locks it again for the people who are in the group now. So whoever was taken out cannot read what comes next.
- **A device that was away.** Each chat keeps two counters, one for messages and one for changes to them. A device says how far it got and receives only the rest, even when messages arrived out of order.
- **Nothing twice.** Each message has an id made on the device. If the answer is lost and it is sent again, the server returns the first one.
- **A call whose people change.** The key of a call is made on a device and sent locked, like a message. When someone is taken out, the others switch to a new key, and the call goes on. One test joins with a valid pass and the wrong key, and gets no picture and no sound.
- **A message that waits, and new devices.** The server keeps it locked, so it cannot lock it again when someone adds a device. Your own devices do that as soon as one is on. If none was, the message is not sent to the wrong set of devices: you are told, and you decide.
- **A server that lies.** The tests also play a dishonest server that adds a device, moves a reaction to another message, swaps a file or slips someone into a chat of two. The app refuses each one.
- **Several servers.** Devices of one chat can be on different servers, and still see one order, with nothing missing and nothing twice. When a server stops, it finishes what it began, and its devices go on with another.

[How it works](docs/HOW-IT-WORKS.md) says exactly what the server can and cannot see. [Diagrams](docs/DIAGRAMS.md) show the architecture, the data flow, the keys and the calls, and [the database](docs/DATABASE.md) shows every table. [Security](docs/SECURITY.md) lists what my own review of the code found and what is still open, and [Measured](docs/MEASURED.md) says how much it carries.

## Tests

282 automated tests cover 210 planned cases, and all pass. GitHub runs the same check on every push.

[docs/PLAN.md](docs/PLAN.md) lists what must be true, and [docs/TESTS.md](docs/TESTS.md) the result of each case. They run against a real PostgreSQL and Redis. The screens run in a real browser, in both languages, light and dark, from a 280-pixel folded phone to a 2560-pixel screen, upright and on their side, with an accessibility check on each. One test uses a chat with only the keyboard.

## Run it

You need Docker. The quickest way takes the finished images, with nothing to download first or fill in:

```sh
docker compose -f oci://docker.io/zackriver/winky up -d --wait -y
```

Open http://localhost:5290. This starts the database, Redis, the call server, a mailbox (http://localhost:8126), one server and the web page. The first start makes its own secrets and tables. The data is kept in volumes when you stop it with `docker compose -p winky-app down`. [compose.run.yaml](compose.run.yaml) is the file behind it.

To work on the code instead:

```sh
cp .env.example .env   # then fill in the three values
docker compose up
```

Open http://localhost:5273. The first start installs the packages, so it takes a few minutes. To talk to yourself, open a second browser or a private window. Emails sent by the app arrive at http://localhost:8125.

To run every check:

```sh
export COMPOSE_FILE=compose.yaml:compose.test.yaml
docker compose run --rm --no-deps web npm ci
sh scripts/check.sh 11
```

To run it built, with several servers behind one door:

```sh
docker compose -f compose.servers.yaml up -d --build
```

Open http://localhost:5280. `SERVERS=5` in front of the command starts five. It has data of its own. `sh scripts/load.sh` measures it.

## Built with

TypeScript, NestJS on Fastify, PostgreSQL with Prisma, Redis, Socket.IO, React, IndexedDB, Caddy, [LiveKit](https://github.com/livekit/livekit) for carrying calls, and [matrix-sdk-crypto](https://github.com/matrix-org/matrix-rust-sdk-crypto-wasm) for the encryption. I did not write my own cryptography.

## What is not there yet

- Notifications were tested with a stand-in for the push services of Google, Mozilla and Apple, not yet through the real ones, and not in Safari.
- Only text can be sent later. Files and answers to a message cannot.
- Calls have been tested on one computer, with the browser's test camera and microphone. They have not been tried between real phones or over a poor connection.
- There is no public server. The setup with several servers was tried on one computer, with one PostgreSQL and one Redis.
- Nobody independent has reviewed the security. I did it myself. Please do not trust it with something that could hurt you.

## Licence

All rights reserved. You may read the code, but not use, copy or publish it. See [LICENSE](LICENSE).
