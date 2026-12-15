# Hand test on a real Android phone (TEC-04)

The automated browser sweep covers phone width and touch. It cannot cover a real camera, real signal loss,
or how long words look on a real screen. Run this on one Android phone, on the dev site, before a demo release.

Mark each line Pass or Fail. For a Fail, write what you saw and take a screenshot.

## Set up

- Sign in as a farmer with at least one farm, a milking cow, a herd with a ration and a pet.
- Set the phone's font size to Large.

## Camera and files

| # | Do this | You should see | Result |
|---|---|---|---|
| 1 | Add a photo to a marketplace listing from the camera | The camera opens; the photo shows in the listing | |
| 2 | Add a video from the gallery that is longer than allowed | A plain sentence saying it is too long and what to do | |
| 3 | Attach a medical document from the gallery | It uploads and opens again | |

## Weak or no signal

| # | Do this | You should see | Result |
|---|---|---|---|
| 4 | Turn on airplane mode, record milk in Daily records | The entry says it is waiting to be sent | |
| 5 | Turn airplane mode off | The entry is sent once, with no duplicate | |
| 6 | Turn on airplane mode, open Nutrition | A plain message about the connection, not a code or a blank page | |

## Long words (repeat in Tamil, Malayalam and Kannada)

| # | Screen | You should see | Result |
|---|---|---|---|
| 7 | A withdrawal warning on an animal | All text wraps; nothing is cut off or scrolls sideways | |
| 8 | A ration preview with warnings | Same | |
| 9 | The Daily records feed entry with a refusal | Same, and the sentence is in your language | |
| 10 | The bottom bar and the "+" quick actions | Labels readable; Nutrition is in the "+" list | |

## Everyday tasks, timed

| # | Task | Target | Result |
|---|---|---|---|
| 11 | Record today's milk for one cow from the home screen | Under 30 seconds | |
| 12 | Record a birth and add the calf | Under 1 minute, no help needed | |

Tester, phone model, Android version, date:
