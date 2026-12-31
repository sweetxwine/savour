import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// Port 3000 matches Supabase's default Site URL, so email links work in development without extra set-up.
export default defineConfig({ plugins: [react(), tailwindcss()], server: { port: 3000 }, build: { target: ['chrome111', 'safari16.4', 'firefox128'] } });
