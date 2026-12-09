# Smart Timetable Generator

Live demo: smart-timetable-gamma.vercel.app

![https://1drv.ms/i/c/573E2E7877CD1001/IQAe8pRvUrBuT6NdCsWHsfItAZ4sV1jhW2gEn4sR1R45_Bg?e=Y8LHNL](screenshot.png)

A web app that builds clash-free college timetables using a constraint solver
(backtracking with forward checking and randomized restarts).

- Tested on a real B.Tech division: 27 sessions scheduled with zero clashes
- Handles labs split into batches, shared teachers and blocked periods
- By-division and by-teacher views, CSV export, print to PDF
- Demo mode schedules up to 10 divisions sharing teachers and rooms

Built with TypeScript and Next.js. The code is in the `solver` folder.