# Smart Timetable Generator

Live demo: smart-timetable-gamma.vercel.app

<img width="965" height="835" alt="Screenshot 2026-12-09 105824" src="https://github.com/user-attachments/assets/d41147c7-813e-43ca-b67e-54158838b6ae" />


A web app that builds clash-free college timetables using a constraint solver
(backtracking with forward checking and randomized restarts).

- Tested on a real B.Tech division: 27 sessions scheduled with zero clashes
- Handles labs split into batches, shared teachers and blocked periods
- By-division and by-teacher views, CSV export, print to PDF
- Demo mode schedules up to 10 divisions sharing teachers and rooms

Built with TypeScript and Next.js. The code is in the `solver` folder.
