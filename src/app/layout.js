import {

  Space_Grotesk,

  Orbitron,

  JetBrains_Mono,

  Noto_Sans,

  Bebas_Neue,

  Alfa_Slab_One,

  Anton,

  Rubik_Mono_One,

  Cinzel,

  Cinzel_Decorative,

} from "next/font/google";

import Navbar from "./components/Navbar";

import Footer from "./components/Footer";

import CursorTrialWrapper from "./components/CursorTrialWrapper";
import PhoenixPet from "./components/PhoenixPet";
import LavaEruption from "./components/LavaEruption";

import ProfileCompletionModal from "./components/ProfileCompletionModal";

import GlobalMealDayModal from "./components/GlobalMealDayModal";

import TeamNudgeWidget from "./components/TeamNudgeWidget";

import NetworkStatusToast from "./components/NetworkStatusToast";

import CartToast from "./components/CartToast";

import DeferredExternalFonts from "./components/DeferredExternalFonts";

import { AuthProvider } from "./context/AuthContext";

import { ProfileProvider } from "./context/ProfileContext";

import { CartProvider } from "./context/CartContext";

import { MusicProvider } from "./context/MusicContext";

import "./globals.css";



const spaceGrotesk = Space_Grotesk({

  subsets: ["latin"],

  variable: "--font-body",

  display: "swap",

});



const orbitron = Orbitron({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});



const jetbrainsMono = JetBrains_Mono({

  subsets: ["latin"],

  variable: "--font-mono",

  display: "swap",

});



// Events pages typography: Noto Sans / Bebas Neue for descriptions and body

// copy, Alfa Slab One / Anton for headings, Rubik Mono One for the event

// name on the detail page.

const notoSans = Noto_Sans({

  subsets: ["latin"],

  variable: "--font-noto",

  display: "swap",

});



const bebasNeue = Bebas_Neue({

  weight: "400",

  subsets: ["latin"],

  variable: "--font-bebas",

  display: "swap",

});



const alfaSlabOne = Alfa_Slab_One({

  weight: "400",

  subsets: ["latin"],

  variable: "--font-alfa",

  display: "swap",

});



const anton = Anton({

  weight: "400",

  subsets: ["latin"],

  variable: "--font-anton",

  display: "swap",

});



const rubikMonoOne = Rubik_Mono_One({

  weight: "400",

  subsets: ["latin"],

  variable: "--font-rubikmono",

  display: "swap",

});



const cinzel = Cinzel({
  subsets: ["latin"],
  variable: "--font-cinzel",
  display: "swap",
});



const cinzelDecorative = Cinzel_Decorative({

  weight: ["400", "700", "900"],

  subsets: ["latin"],

  variable: "--font-cinzel-decorative",

  display: "swap",

});



export const metadata = {
  metadataBase: new URL('https://www.dhanakiist.org'),

  title: {
    default: 'Dhanak 2027 - Ember from Ashes | IIST Thiruvananthapuram',
    template: '%s | Dhanak 2027 · IIST',
  },

  description:
    'Official website of Dhanak 2027 (Ember from Ashes) — the Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST), Valiamala, Thiruvananthapuram. Explore online workshops, cultural events, competitions, and registrations.',

  keywords: [
    'Dhanak 2027',
    'DHANAK 2027',
    'Dhanak IIST',
    'Dhanak 2027 IIST',
    'IIST Cultural Fest',
    'Ember from Ashes',
    'Indian Institute of Space Science and Technology',
    'IIST Thiruvananthapuram',
    'Dhanak Workshops',
    'Dhanak Events',
    'dhanakiist.org',
  ],

  alternates: {
    canonical: '/',
  },

  openGraph: {
    type: 'website',
    locale: 'en_IN',
    url: 'https://www.dhanakiist.org',
    siteName: 'Dhanak 2027 · IIST',
    title: 'Dhanak 2027 — Ember from Ashes | Annual Cultural Festival of IIST',
    description:
      'Official website of Dhanak 2027 at Indian Institute of Space Science and Technology (IIST), Thiruvananthapuram. Register for workshops, competitions, and campus events.',
    images: [
      {
        url: '/assets/dhanak-logo.png',
        width: 512,
        height: 512,
        alt: 'Dhanak 2027 — Ember from Ashes Official Emblem',
      },
    ],
  },

  twitter: {
    card: 'summary_large_image',
    title: 'Dhanak 2027 — Ember from Ashes | IIST',
    description:
      'Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST), Thiruvananthapuram.',
    images: ['/assets/dhanak-logo.png'],
  },

  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },

  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon-48.png', type: 'image/png', sizes: '48x48' },
      { url: '/icon-96.png', type: 'image/png', sizes: '96x96' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: '/favicon.ico',
    apple: '/apple-icon.png',
  },
};

const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      name: 'Dhanak 2027 — IIST',
      alternateName: ['DHANAK 2027', 'Dhanak Organizing Committee, IIST'],
      url: 'https://www.dhanakiist.org',
      logo: {
        '@type': 'ImageObject',
        url: 'https://www.dhanakiist.org/icon-192.png',
        width: 192,
        height: 192,
      },
      email: 'helpdesk.dhanak2027@gmail.com',
    },
    {
      '@type': 'WebSite',
      name: 'Dhanak 2027',
      alternateName: ['DHANAK 2027', 'Dhanak IIST', 'Dhanak — Ember from Ashes'],
      url: 'https://www.dhanakiist.org',
    },
    {
      '@type': 'Event',
      name: 'Dhanak 2027 — Ember from Ashes',
      description:
        'The Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST), Valiamala, Thiruvananthapuram featuring workshops, competitions, and performances.',
      startDate: '2026-12-20T09:00:00+05:30',
      endDate: '2027-03-31T21:00:00+05:30',
      url: 'https://www.dhanakiist.org',
      image: 'https://www.dhanakiist.org/assets/dhanak-logo.png',
      eventAttendanceMode: 'https://schema.org/MixedEventAttendanceMode',
      eventStatus: 'https://schema.org/EventScheduled',
      location: {
        '@type': 'Place',
        name: 'Indian Institute of Space Science and Technology (IIST)',
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Valiamala P.O.',
          addressLocality: 'Thiruvananthapuram',
          addressRegion: 'Kerala',
          postalCode: '695547',
          addressCountry: 'IN',
        },
      },
      performer: {
        '@type': 'Organization',
        name: 'Dhanak 2027 · IIST Cultural & Technical Clubs',
      },
      offers: {
        '@type': 'Offer',
        url: 'https://www.dhanakiist.org/workshop',
        price: '199',
        priceCurrency: 'INR',
        availability: 'https://schema.org/InStock',
        validFrom: '2026-11-20T00:00:00+05:30',
      },
      organizer: {
        '@type': 'Organization',
        name: 'Dhanak Organizing Committee, IIST',
        url: 'https://www.dhanakiist.org',
        logo: 'https://www.dhanakiist.org/icon-192.png',
        email: 'helpdesk.dhanak2027@gmail.com',
      },
    },
  ],
};



export const viewport = {

  width: 'device-width',

  initialScale: 1,

  // Extend under the iPhone notch / Dynamic Island; content is padded back
  // in with env(safe-area-inset-*) in globals.css.
  viewportFit: 'cover',

  // Colours the Android Chrome address bar and iOS Safari status area.
  themeColor: '#0C0A09',

}



export default function RootLayout({ children }) {

  return (

    <html

      lang="en"

      className={`${spaceGrotesk.variable} ${orbitron.variable} ${jetbrainsMono.variable} ${notoSans.variable} ${bebasNeue.variable} ${alfaSlabOne.variable} ${anton.variable} ${rubikMonoOne.variable} ${cinzel.variable} ${cinzelDecorative.variable}`}

    >

      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://fonts.cdnfonts.com" crossOrigin="anonymous" />

        <noscript>
          <link href="https://fonts.cdnfonts.com/css/black-mustang" rel="stylesheet" />
          <link href="https://fonts.cdnfonts.com/css/bad-coma" rel="stylesheet" />
          <link href="https://fonts.googleapis.com/css2?family=Rubik+Glitch&display=swap" rel="stylesheet" />
          <link
            href="https://fonts.googleapis.com/css2?family=Cinzel+Decorative:wght@700;900&family=Cinzel:wght@600;700;800&family=Google+Sans:wght@400;500;700&display=swap"
            rel="stylesheet"
          />
        </noscript>

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
      </head>

      <body className="min-h-dvh text-white antialiased">

        <AuthProvider>

          <ProfileProvider>

            <CartProvider>

              <MusicProvider>

                <CursorTrialWrapper />
                <PhoenixPet />
                <LavaEruption />

                <ProfileCompletionModal />

                <GlobalMealDayModal />

                <TeamNudgeWidget />

                <NetworkStatusToast />

                <CartToast />

                <DeferredExternalFonts />

                <Navbar />

                <main className="relative min-h-0">{children}</main>

                <Footer />

              </MusicProvider>

            </CartProvider>

          </ProfileProvider>

        </AuthProvider>

      </body>

    </html>

  )

}

