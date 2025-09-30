Autoposter (quick start)
-----------------------
1) Docker Desktop açık.
2) PowerShell (Admin):
   docker compose build
   docker compose up -d
3) Kontrol:
   - Backend: http://localhost:8000/health
   - Frontend: http://localhost:3000
4) FEEDS ekleyin (.env.local) ve log:
   docker compose logs worker -f
