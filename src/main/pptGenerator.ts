import fs from 'node:fs/promises'
import path from 'node:path'
import PptxGenJS from 'pptxgenjs'

export type PptThemeName =
  | 'midnight-indigo'
  | 'ocean-blue'
  | 'emerald-clean'
  | 'warm-sunset'
  | 'minimal-light'

export interface PptCardItem {
  title: string
  value?: string
  description: string
}

export interface PptSlideSpec {
  layout?: 'title' | 'bullets' | 'two-column' | 'cards' | 'table' | 'quote' | 'ending'
  title: string
  subtitle?: string
  bullets?: string[]
  leftTitle?: string
  leftBullets?: string[]
  rightTitle?: string
  rightBullets?: string[]
  cards?: PptCardItem[]
  tableHeaders?: string[]
  tableRows?: string[][]
  quote?: string
  quoteAuthor?: string
  notes?: string
}

export interface CreatePptSpec {
  title: string
  subtitle?: string
  author?: string
  theme?: PptThemeName
  slides: PptSlideSpec[]
}

interface ThemePalette {
  bg: string
  surface: string
  surfaceAlt: string
  primary: string
  accent: string
  text: string
  muted: string
  border: string
  isDark: boolean
}

const THEMES: Record<PptThemeName, ThemePalette> = {
  'midnight-indigo': {
    bg: '0F172A',
    surface: '1E293B',
    surfaceAlt: '273549',
    primary: '6366F1',
    accent: '38BDF8',
    text: 'F8FAFC',
    muted: '94A3B8',
    border: '334155',
    isDark: true
  },
  'ocean-blue': {
    bg: 'F8FAFC',
    surface: 'FFFFFF',
    surfaceAlt: 'EFF6FF',
    primary: '2563EB',
    accent: '0EA5E9',
    text: '0F172A',
    muted: '475569',
    border: 'CBD5E1',
    isDark: false
  },
  'emerald-clean': {
    bg: 'F7FDFB',
    surface: 'FFFFFF',
    surfaceAlt: 'ECFDF5',
    primary: '059669',
    accent: '14B8A6',
    text: '064E3B',
    muted: '475569',
    border: 'A7F3D0',
    isDark: false
  },
  'warm-sunset': {
    bg: '18121E',
    surface: '271E30',
    surfaceAlt: '342640',
    primary: 'F43F5E',
    accent: 'FB923C',
    text: 'FFF7ED',
    muted: 'CBD5E1',
    border: '4C375E',
    isDark: true
  },
  'minimal-light': {
    bg: 'FFFFFF',
    surface: 'F8FAFC',
    surfaceAlt: 'F1F5F9',
    primary: '18181B',
    accent: '4F46E5',
    text: '18181B',
    muted: '52525B',
    border: 'E2E8F0',
    isDark: false
  }
}

const FONT_FACE = 'Microsoft YaHei'

function safeStr(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  return fallback
}

function safeList(val: unknown): string[] {
  if (!Array.isArray(val)) return []
  return val.map((x) => safeStr(x)).filter((s) => s.length > 0)
}

function addHeaderChrome(
  slide: PptxGenJS.Slide,
  palette: ThemePalette,
  deckTitle: string,
  slideTitle: string,
  subtitle: string | undefined,
  pageNo: number,
  totalPages: number
): void {
  slide.background = { color: palette.bg }

  // Top thin accent bar
  slide.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.08,
    fill: { color: palette.primary },
    line: { color: palette.primary, width: 0 }
  })

  // Left vertical accent pill next to title
  slide.addShape('roundRect', {
    x: 0.65,
    y: 0.52,
    w: 0.1,
    h: 0.54,
    rectRadius: 0.05,
    fill: { color: palette.accent },
    line: { color: palette.accent, width: 0 }
  })

  slide.addText(slideTitle, {
    x: 0.88,
    y: 0.45,
    w: 11.4,
    h: 0.62,
    fontFace: FONT_FACE,
    fontSize: 24,
    bold: true,
    color: palette.text,
    valign: 'middle'
  })

  if (subtitle) {
    slide.addText(subtitle, {
      x: 0.88,
      y: 1.05,
      w: 11.4,
      h: 0.36,
      fontFace: FONT_FACE,
      fontSize: 13,
      color: palette.muted
    })
  }

  // Subtle divider line
  slide.addShape('rect', {
    x: 0.65,
    y: subtitle ? 1.48 : 1.24,
    w: 12.03,
    h: 0.015,
    fill: { color: palette.border },
    line: { color: palette.border, width: 0 }
  })

  // Footer
  slide.addText(deckTitle, {
    x: 0.65,
    y: 7.05,
    w: 9.0,
    h: 0.3,
    fontFace: FONT_FACE,
    fontSize: 10,
    color: palette.muted
  })
  slide.addText(`${pageNo} / ${totalPages}`, {
    x: 11.3,
    y: 7.05,
    w: 1.38,
    h: 0.3,
    fontFace: FONT_FACE,
    fontSize: 10,
    align: 'right',
    color: palette.muted
  })
}

function renderCoverSlide(
  slide: PptxGenJS.Slide,
  palette: ThemePalette,
  title: string,
  subtitle: string,
  author: string
): void {
  slide.background = { color: palette.bg }

  // Decorative accent geometry on right side
  slide.addShape('rect', {
    x: 9.6,
    y: 0,
    w: 3.733,
    h: 7.5,
    fill: { color: palette.surface },
    line: { color: palette.surface, width: 0 }
  })
  slide.addShape('roundRect', {
    x: 10.1,
    y: 1.4,
    w: 2.7,
    h: 2.7,
    rectRadius: 0.25,
    fill: { color: palette.primary, transparency: 15 },
    line: { color: palette.accent, width: 1.5 }
  })
  slide.addShape('roundRect', {
    x: 10.65,
    y: 3.45,
    w: 2.15,
    h: 2.15,
    rectRadius: 0.22,
    fill: { color: palette.accent, transparency: 25 },
    line: { color: palette.accent, width: 1 }
  })

  // Left accent pill
  slide.addShape('roundRect', {
    x: 0.85,
    y: 1.75,
    w: 1.35,
    h: 0.1,
    rectRadius: 0.05,
    fill: { color: palette.accent },
    line: { color: palette.accent, width: 0 }
  })

  slide.addText(title, {
    x: 0.85,
    y: 2.05,
    w: 8.3,
    h: 1.85,
    fontFace: FONT_FACE,
    fontSize: 38,
    bold: true,
    color: palette.text,
    valign: 'top',
    wrap: true
  })

  if (subtitle) {
    slide.addText(subtitle, {
      x: 0.85,
      y: 4.05,
      w: 8.2,
      h: 1.1,
      fontFace: FONT_FACE,
      fontSize: 18,
      color: palette.muted,
      valign: 'top',
      wrap: true
    })
  }

  const metaLine = [author || 'MoMo Studio AI Agent', new Date().toLocaleDateString('zh-CN')]
    .filter(Boolean)
    .join('  ·  ')

  slide.addText(metaLine, {
    x: 0.85,
    y: 6.3,
    w: 8.0,
    h: 0.45,
    fontFace: FONT_FACE,
    fontSize: 13,
    color: palette.accent
  })
}

function renderEndingSlide(
  slide: PptxGenJS.Slide,
  palette: ThemePalette,
  title: string,
  subtitle: string
): void {
  slide.background = { color: palette.bg }
  slide.addShape('rect', {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.12,
    fill: { color: palette.primary },
    line: { color: palette.primary, width: 0 }
  })
  slide.addShape('roundRect', {
    x: 1.5,
    y: 1.65,
    w: 10.333,
    h: 4.1,
    rectRadius: 0.25,
    fill: { color: palette.surface },
    line: { color: palette.border, width: 1.2 }
  })
  slide.addText(title || '感谢聆听', {
    x: 1.9,
    y: 2.35,
    w: 9.533,
    h: 1.2,
    fontFace: FONT_FACE,
    fontSize: 38,
    bold: true,
    align: 'center',
    color: palette.text
  })
  slide.addText(subtitle || 'Powered by MoMo Studio · 本地优先智能桌面工作站', {
    x: 2.1,
    y: 3.75,
    w: 9.133,
    h: 1.0,
    fontFace: FONT_FACE,
    fontSize: 16,
    align: 'center',
    color: palette.accent,
    wrap: true
  })
}

export async function generatePresentationFile(
  targetPath: string,
  spec: CreatePptSpec
): Promise<{ slideCount: number; outputPath: string; theme: PptThemeName }> {
  const themeKey: PptThemeName =
    spec.theme && spec.theme in THEMES ? spec.theme : 'midnight-indigo'
  const palette = THEMES[themeKey]
  const deckTitle = safeStr(spec.title, 'MoMo Studio 演示文稿')
  const deckSubtitle = safeStr(spec.subtitle)
  const deckAuthor = safeStr(spec.author, 'MoMo Studio')

  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE' // 13.333 x 7.5 inches (16:9)
  pptx.title = deckTitle
  pptx.subject = deckSubtitle || deckTitle
  pptx.author = deckAuthor

  const inputSlides = Array.isArray(spec.slides) ? spec.slides : []
  const hasExplicitCover = inputSlides.length > 0 && inputSlides[0].layout === 'title'

  const allSlides: PptSlideSpec[] = hasExplicitCover
    ? inputSlides
    : [
        {
          layout: 'title',
          title: deckTitle,
          subtitle: deckSubtitle
        },
        ...inputSlides
      ]

  const totalPages = Math.max(1, allSlides.length)

  allSlides.forEach((s, idx) => {
    const slide = pptx.addSlide()
    const layout = s.layout || (idx === 0 ? 'title' : s.cards?.length ? 'cards' : s.tableHeaders?.length ? 'table' : s.leftBullets?.length || s.rightBullets?.length ? 'two-column' : 'bullets')
    const title = safeStr(s.title, `第 ${idx + 1} 页`)
    const subtitle = safeStr(s.subtitle) || undefined
    const pageNo = idx + 1

    if (s.notes && safeStr(s.notes)) {
      slide.addNotes(safeStr(s.notes))
    }

    if (layout === 'title') {
      renderCoverSlide(slide, palette, title, subtitle || deckSubtitle, deckAuthor)
      return
    }

    if (layout === 'ending') {
      renderEndingSlide(slide, palette, title, subtitle || safeList(s.bullets).join(' · '))
      return
    }

    addHeaderChrome(slide, palette, deckTitle, title, subtitle, pageNo, totalPages)
    const contentTop = subtitle ? 1.72 : 1.5

    if (layout === 'cards' && Array.isArray(s.cards) && s.cards.length > 0) {
      const cards = s.cards.slice(0, 6)
      const cols = cards.length <= 3 ? cards.length : cards.length === 4 ? 2 : 3
      const rows = Math.ceil(cards.length / cols)
      const gapX = 0.32
      const gapY = 0.3
      const totalW = 12.03
      const totalH = 6.75 - contentTop
      const cardW = (totalW - gapX * (cols - 1)) / cols
      const cardH = (totalH - gapY * (rows - 1)) / rows

      cards.forEach((card, cIdx) => {
        const col = cIdx % cols
        const row = Math.floor(cIdx / cols)
        const x = 0.65 + col * (cardW + gapX)
        const y = contentTop + row * (cardH + gapY)

        slide.addShape('roundRect', {
          x,
          y,
          w: cardW,
          h: cardH,
          rectRadius: 0.14,
          fill: { color: palette.surface },
          line: { color: palette.border, width: 1 }
        })
        slide.addShape('rect', {
          x: x + 0.16,
          y: y + 0.14,
          w: 0.65,
          h: 0.07,
          fill: { color: cIdx % 2 === 0 ? palette.primary : palette.accent },
          line: { color: cIdx % 2 === 0 ? palette.primary : palette.accent, width: 0 }
        })

        let textCursorY = y + 0.32
        if (card.value) {
          slide.addText(safeStr(card.value), {
            x: x + 0.22,
            y: textCursorY,
            w: cardW - 0.44,
            h: 0.55,
            fontFace: FONT_FACE,
            fontSize: 24,
            bold: true,
            color: palette.accent
          })
          textCursorY += 0.56
        }

        slide.addText(safeStr(card.title, `亮点 ${cIdx + 1}`), {
          x: x + 0.22,
          y: textCursorY,
          w: cardW - 0.44,
          h: 0.45,
          fontFace: FONT_FACE,
          fontSize: 16,
          bold: true,
          color: palette.text
        })
        textCursorY += 0.48

        slide.addText(safeStr(card.description), {
          x: x + 0.22,
          y: textCursorY,
          w: cardW - 0.44,
          h: Math.max(0.6, y + cardH - textCursorY - 0.18),
          fontFace: FONT_FACE,
          fontSize: 13,
          color: palette.muted,
          valign: 'top',
          wrap: true
        })
      })
      return
    }

    if (layout === 'two-column') {
      const colW = 5.82
      const colH = 6.72 - contentTop
      const leftX = 0.65
      const rightX = 6.86

      const drawColumn = (x: number, colTitle: string, items: string[], accentColor: string): void => {
        slide.addShape('roundRect', {
          x,
          y: contentTop,
          w: colW,
          h: colH,
          rectRadius: 0.15,
          fill: { color: palette.surface },
          line: { color: palette.border, width: 1 }
        })
        slide.addShape('rect', {
          x,
          y: contentTop,
          w: colW,
          h: 0.09,
          fill: { color: accentColor },
          line: { color: accentColor, width: 0 }
        })
        slide.addText(colTitle, {
          x: x + 0.28,
          y: contentTop + 0.24,
          w: colW - 0.56,
          h: 0.46,
          fontFace: FONT_FACE,
          fontSize: 17,
          bold: true,
          color: palette.text
        })
        const bulletObjs = items.map((line) => ({
          text: line,
          options: {
            bullet: { code: '2022', color: accentColor },
            breakLine: true,
            paraSpaceAfter: 10
          }
        }))
        slide.addText(bulletObjs, {
          x: x + 0.28,
          y: contentTop + 0.82,
          w: colW - 0.56,
          h: colH - 1.0,
          fontFace: FONT_FACE,
          fontSize: 14,
          color: palette.muted,
          valign: 'top',
          wrap: true
        })
      }

      const fallbackBullets = safeList(s.bullets)
      const half = Math.ceil(fallbackBullets.length / 2)
      drawColumn(
        leftX,
        safeStr(s.leftTitle, '核心要点'),
        safeList(s.leftBullets).length > 0 ? safeList(s.leftBullets) : fallbackBullets.slice(0, half),
        palette.primary
      )
      drawColumn(
        rightX,
        safeStr(s.rightTitle, '关键优势'),
        safeList(s.rightBullets).length > 0 ? safeList(s.rightBullets) : fallbackBullets.slice(half),
        palette.accent
      )
      return
    }

    if (layout === 'table' && Array.isArray(s.tableHeaders) && s.tableHeaders.length > 0) {
      const headers = s.tableHeaders.map((h) => ({
        text: safeStr(h),
        options: {
          bold: true,
          color: 'FFFFFF',
          fill: { color: palette.primary },
          align: 'left' as const,
          valign: 'middle' as const
        }
      }))
      const rows = (Array.isArray(s.tableRows) ? s.tableRows : []).slice(0, 10).map((row, rIdx) =>
        s.tableHeaders!.map((_h, cIdx) => ({
          text: safeStr(row[cIdx]),
          options: {
            color: palette.text,
            fill: { color: rIdx % 2 === 0 ? palette.surface : palette.surfaceAlt },
            valign: 'middle' as const
          }
        }))
      )

      slide.addTable([headers, ...rows], {
        x: 0.65,
        y: contentTop,
        w: 12.03,
        fontFace: FONT_FACE,
        fontSize: 13,
        border: { type: 'solid', color: palette.border, pt: 1 },
        autoPage: false
      })
      return
    }

    if (layout === 'quote') {
      slide.addShape('roundRect', {
        x: 1.0,
        y: contentTop + 0.5,
        w: 11.33,
        h: 3.6,
        rectRadius: 0.2,
        fill: { color: palette.surface },
        line: { color: palette.primary, width: 1.5 }
      })
      slide.addText(`“${safeStr(s.quote || safeList(s.bullets)[0] || title)}”`, {
        x: 1.5,
        y: contentTop + 1.0,
        w: 10.33,
        h: 2.0,
        fontFace: FONT_FACE,
        fontSize: 24,
        italic: true,
        bold: true,
        align: 'center',
        valign: 'middle',
        color: palette.text,
        wrap: true
      })
      if (s.quoteAuthor) {
        slide.addText(`—— ${safeStr(s.quoteAuthor)}`, {
          x: 1.5,
          y: contentTop + 3.2,
          w: 10.33,
          h: 0.5,
          fontFace: FONT_FACE,
          fontSize: 14,
          align: 'right',
          color: palette.accent
        })
      }
      return
    }

    // Default: bullets layout in a clean structured card
    const bullets = safeList(s.bullets)
    slide.addShape('roundRect', {
      x: 0.65,
      y: contentTop,
      w: 12.03,
      h: 6.72 - contentTop,
      rectRadius: 0.16,
      fill: { color: palette.surface },
      line: { color: palette.border, width: 1 }
    })

    if (bullets.length > 0) {
      const bulletObjs = bullets.map((item) => ({
        text: item,
        options: {
          bullet: { code: '25B8', color: palette.accent },
          breakLine: true,
          paraSpaceAfter: 12
        }
      }))
      slide.addText(bulletObjs, {
        x: 1.05,
        y: contentTop + 0.35,
        w: 11.2,
        h: 6.72 - contentTop - 0.65,
        fontFace: FONT_FACE,
        fontSize: bullets.length > 6 ? 14 : 16,
        color: palette.text,
        valign: 'top',
        wrap: true
      })
    }
  })

  const finalPath = targetPath.toLowerCase().endsWith('.pptx') ? targetPath : `${targetPath}.pptx`
  await fs.mkdir(path.dirname(finalPath), { recursive: true })
  await pptx.writeFile({ fileName: finalPath })

  return {
    slideCount: totalPages,
    outputPath: finalPath,
    theme: themeKey
  }
}
