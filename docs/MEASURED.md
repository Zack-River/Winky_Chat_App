# What was measured

How much Winky carries, and what happens when a server stops. Measured on 31 December 2026 with `sh scripts/load.sh`.

**Read this first.** Everything ran on one laptop: the servers, PostgreSQL, Redis, the door and the 1000 invented devices that write. Together they had 4 processor cores (Intel i7-9750H) and 6 GB of memory, with a few idle programs beside them. So these numbers compare one setup with another. They do not say what a real server on the internet would carry. The devices are a script, not browsers, so locking and opening messages is not in the times.

## More servers carry more

1000 devices are connected. Four of five messages go to a chat of two, the fifth to a group of 20, so each message reaches four to five devices. Messages leave on a clock for ten seconds, whether or not the server keeps up. The time runs from the moment a message should leave until another device has it.

| Messages a second | 1 server | 2 servers | 3 servers |
| --- | --- | --- | --- |
| 50 | 474 ms (977) | 34 ms (194) | 21 ms (93) |
| 100 | 2963 ms (4098) | 158 ms (686) | 38 ms (382) |
| 150 | not tried | 3348 ms (5852) | 625 ms (1169) |
| 200 | not tried | not tried | 2411 ms (3332) |

The first number is the middle one. In brackets: 99 of 100 were faster. A step is not tried once the one before took more than three seconds to answer.

So on this laptop one server is comfortable below 50 messages a second, two at 50 and three at 100. Beyond that, messages wait in line and arrive late. **In every run, no message was missing, refused or doubled.**

## A server stops

Three servers, 1000 devices, 100 messages a second. After about five seconds, one server gets the order to stop. Two runs:

| | First | Second |
| --- | --- | --- |
| Devices that had to move | 334 | 333 |
| Time without a connection, middle (longest) | 1.5 s (3.4) | 1.7 s (3.9) |
| Requests that failed | 0 | 0 |
| Messages lost or doubled | 0 | 0 |
| Longest time a message took | 7.7 s | 7.4 s |
| The server was gone after | 2.3 s | 2.7 s |

For those seconds two servers do the work of three, and everyone who moved asks what they missed. That is why messages are slower then.

## One big group, and coming back

| What | Middle | Slowest |
| --- | --- | --- |
| A message in a group of 256, until the last device has it | 24 ms | 29 ms |
| A device that missed 500 messages gets them | 37 ms | 59 ms |
| Fifty such devices in the same moment | 730 ms | 857 ms |

## What measuring found

- **The database planned every question again.** Now it remembers the plans, and one message costs it 4 ms of processor time instead of 10.
- **Some questions were asked for nothing.** Who is signed in took two questions and takes one. Looking for people to notify took up to five, and takes one when nobody there has notifications on. A message costs its server 12 ms of processor time instead of 18.
- **A stopping server took its devices back.** They were told to go, and the door sent them to the server with the fewest connections: the one that was stopping. It took 16 to 22 seconds, and some requests failed. Now it closes its door first and lets the devices go in small groups.

The two processor times were taken at 30 messages a second with one server.

## What was not measured

Calls, files, several machines, a slow network, and more than 1000 devices.
