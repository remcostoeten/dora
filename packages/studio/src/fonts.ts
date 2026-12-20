/*
 * Imported as individual CSS modules instead of @import lines in styles.css:
 * Tailwind's postcss plugin inlines @imports without rebasing url(./files/…),
 * which drops the woff2 assets from the build. As JS imports, each file is
 * processed by the bundler on its own and the font assets are emitted.
 */
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-600.css'
