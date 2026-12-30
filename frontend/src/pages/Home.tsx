import { useEffect, useLayoutEffect, useState } from 'react'
import { dropHomeFirstPaint } from '../utils/homeFirstPaint'
import apiService from '../services/api'
import type { PublicHome } from '../services/api/modules/homePage'
import { HomeHeader } from '../components/home/HomeHeader'
import { HomeFooter } from '../components/home/HomeFooter'
import {
  HeroSection, ProofBand, PersonasSection, ToolsSection, FeatureDirectory, HowItWorks, TrustSection, TestimonialsSection,
  FaqSection, ClosingSection,
} from '../components/home/HomeSections'
import { FALLBACK_HOME } from '../components/home/homeContent'
import { useHomeHead } from '../components/home/useHomeHead'
import './Home.css'

/**
 * The public home page (owner 2026-12-29, docs/modules/home-page-ledger.md). Says what waytovet is, opens the right door for
 * each kind of visitor, lists what the app really does, and shows only true proof: numbers counted by the server that have
 * reached the admin's minimum, testimonials the admin published with the person's consent, company facts from the one brand
 * record. Sections for a switched-off module are not shown. If the server answer cannot be read, the page still works with
 * no numbers, no testimonials and optional sections hidden.
 */
export default function Home() {
  const [home, setHome] = useState<PublicHome>(FALLBACK_HOME)
  // The live hero takes the place of the HTML first paint in the same frame (HP-021).
  useLayoutEffect(() => { dropHomeFirstPaint() }, [])

  useEffect(() => {
    let live = true
    apiService.getPublicHome()
      .then(r => { if (live && r?.data?.brand) setHome(r.data) })
      .catch(() => { /* the page stays on the safe fallback: nothing on it depends on this answer to work */ })
    return () => { live = false }
  }, [])

  useHomeHead(home)

  return (
    <div className="home-page">
      <HomeHeader home={home} />
      <main id="hp-main" tabIndex={-1}>
        <HeroSection home={home} />
        <ProofBand home={home} />
        <PersonasSection home={home} />
        <ToolsSection home={home} />
        <FeatureDirectory home={home} />
        <HowItWorks home={home} />
        <TrustSection home={home} />
        <TestimonialsSection home={home} />
        <FaqSection home={home} />
        <ClosingSection />
      </main>
      <HomeFooter home={home} />
    </div>
  )
}
