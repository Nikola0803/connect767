import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import generateDesignHandler from './api/generate-design.js'
import generateUniformDesignHandler from './api/generate-uniform-design.js'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

// Co-locate related lazy modules without pulling their shared dependencies
// (such as the homepage's blog cards or the checkout SDK) into the group.
const featureChunk = (name, test) => ({ name, test, includeDependenciesRecursively: false })

function localApiPlugin(mode) {
  const serverEnv = loadEnv(mode, process.cwd(), '')
  for (const key of ['OPENAI_API_KEY', 'OPENAI_IMAGE_MODEL', 'OPENAI_IMAGE_PREVIEW_QUALITY', 'OPENAI_IMAGE_PROOF_QUALITY', 'OPENAI_TEXT_MODEL']) {
    if (serverEnv[key]) process.env[key] = serverEnv[key]
  }

  const mountApi = (server, path, handler) => {
    server.middlewares.use(path, async (req, res) => {
      if (req.method === 'POST') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        try {
          req.body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        } catch {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Invalid JSON request.' }))
          return
        }
      }
      res.status = (status) => {
        res.statusCode = status
        return res
      }
      res.json = (payload) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(payload))
      }
      await handler(req, res)
    })
  }

  return {
    name: 'connect767-local-api',
    configureServer(server) {
      mountApi(server, '/api/generate-design', generateDesignHandler)
      mountApi(server, '/api/generate-uniform-design', generateUniformDesignHandler)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  root: projectRoot,
  plugins: [react(), tailwindcss(), localApiPlugin(mode)],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Compress startup modules together while keeping route imports lazy.
          // Keep shared wizard controls and account routes compressed together
          // without eagerly loading the listing editor on public pages.
          groups: [
            { name: 'app-shell', tags: ['$initial'] },
            featureChunk('info', /[\\/](About|Terms|Privacy|Help|NotFound)Page\.jsx$/),
            featureChunk('articles', /[\\/](Blog(Post)?Page|sanitizeHtml)\.jsx?$/),
            featureChunk('booking-controls', /[\\/](Booking(NotificationHistory|ReminderPreferences|TimezoneSelect|AlertsInbox|CalendarActions)|bookingCalendar|customerBookings)\.jsx?$/),
            featureChunk('catalog', /[\\/]((Shop|ProductDetail)Page|[Ss]hopReviews|ProductCard|Studio|product(Categories|Sorting|SizeGuide)|(use)?ReadyMadeImageProtection)\.jsx?$/),
            { name: 'ui', test: /[\\/](Button|FormField|DemoModeNotice|States|useAsync|TierBadge|DefaultListingCover)\.jsx?$/ },
            { name: 'account', test: /((Auth|ForgotPassword|ResetPassword)Page|AuthLayout)\.jsx/ },
            featureChunk('listing-ui', /[\\/](DirectoryListingCard|ListingTierCards|ShareMenu|ProfileNetworkActions|NetworkList|listingSocialMetadata|profileChoices)\.jsx?$/),
            featureChunk('directory', /[\\/](DirectoryPage|listingSorting|MatchPage)\.jsx?$/),
            featureChunk('delivery', /[\\/](DominicaCheckoutNotice|dominicaCheckout|readyMadeSocks)\.jsx?$/),
            featureChunk('roster', /[\\/](ReadyMadeArtworkFiles|ReadyMadeCheckoutRoster|readyMadeArtwork|CartDrawer)\.jsx?$/),
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: fileURLToPath(new URL('./src/test/setup.js', import.meta.url)),
  },
}))
