EO2MATE Sports GitHub Pages build fix

Copy the contents of this folder into the repository root, including .github.
Commit package-lock.json together with apps/web/package.json and vite.config.ts.
The workflow now uses npm ci with the included lockfile.

Vite compiles React TSX using its built-in esbuild integration. The Babel-based
React plugin is removed to avoid the failing @babel/helpers resolution.
Production JSX remains supported. React Fast Refresh during development is
no longer enabled by the plugin.

Verified locally with npm ci and npm --workspace apps/web run build.
GitHub Actions and the live deployment have not been verified.
Keep your existing Supabase GitHub Actions secrets.
