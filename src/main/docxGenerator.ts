import fs from 'node:fs/promises'
import path from 'node:path'
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  LineRuleType,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType
} from 'docx'

export interface DocxSectionSpec {
  heading?: string
  level?: 1 | 2 | 3
  paragraphs?: string[]
  bullets?: string[]
  callout?: string
  tableHeaders?: string[]
  tableRows?: string[][]
}

export interface CreateDocxSpec {
  title: string
  subtitle?: string
  author?: string
  sections: DocxSectionSpec[]
}

const FONT = 'Microsoft YaHei'
const PRIMARY = '4F46E5'
const CALLOUT_BG = 'EFF6FF'
const STRIPE_BG = 'F8FAFC'
const BORDER = 'CBD5E1'
const TEXT = '1E293B'
const MUTED = '64748B'

const FINE_BORDER = { style: BorderStyle.SINGLE, size: 4, color: BORDER }
const CELL_MARGINS = { top: 90, bottom: 90, left: 120, right: 120 }

function makeRun(
  text: string,
  options: { bold?: boolean; color?: string; size?: number } = {}
): TextRun {
  return new TextRun({
    text,
    font: FONT,
    bold: options.bold ?? false,
    color: options.color ?? TEXT,
    size: options.size ?? 22
  })
}

const HEADING_LEVELS = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3
} as const

function buildTable(section: DocxSectionSpec): Table {
  const headers = section.tableHeaders ?? []
  const rows = section.tableRows ?? []
  const columnCount = Math.max(headers.length, ...rows.map((r) => r.length), 1)
  const cellWidth = {
    size: Math.floor(10000 / columnCount) / 100,
    type: WidthType.PERCENTAGE
  }

  const tableRows: TableRow[] = []

  if (headers.length > 0) {
    tableRows.push(
      new TableRow({
        tableHeader: true,
        children: headers.map(
          (header) =>
            new TableCell({
              width: cellWidth,
              margins: CELL_MARGINS,
              verticalAlign: VerticalAlign.CENTER,
              shading: { type: ShadingType.CLEAR, fill: PRIMARY },
              children: [
                new Paragraph({
                  spacing: { before: 0, after: 0 },
                  children: [makeRun(header, { bold: true, color: 'FFFFFF', size: 21 })]
                })
              ]
            })
        )
      })
    )
  }

  rows.forEach((cells, rowIndex) => {
    const shaded = rowIndex % 2 === 1
    tableRows.push(
      new TableRow({
        children: Array.from({ length: columnCount }, (_, colIndex) =>
          new TableCell({
            width: cellWidth,
            margins: CELL_MARGINS,
            verticalAlign: VerticalAlign.CENTER,
            ...(shaded ? { shading: { type: ShadingType.CLEAR, fill: STRIPE_BG } } : {}),
            children: [
              new Paragraph({
                spacing: { before: 0, after: 0, line: 300, lineRule: LineRuleType.AUTO },
                children: [makeRun(cells[colIndex] ?? '')]
              })
            ]
          })
        )
      })
    )
  })

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: FINE_BORDER,
      bottom: FINE_BORDER,
      left: FINE_BORDER,
      right: FINE_BORDER,
      insideHorizontal: FINE_BORDER,
      insideVertical: FINE_BORDER
    },
    rows: tableRows
  })
}

export async function generateWordDocument(
  targetPath: string,
  spec: CreateDocxSpec
): Promise<{ outputPath: string; sectionCount: number }> {
  const finalPath = /\.docx$/i.test(targetPath) ? targetPath : `${targetPath}.docx`
  await fs.mkdir(path.dirname(finalPath), { recursive: true })

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 140 },
      children: [makeRun(spec.title, { bold: true, color: PRIMARY, size: 40 })]
    })
  ]

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 140 },
        children: [makeRun(spec.subtitle, { color: MUTED, size: 22 })]
      })
    )
  }

  const metaParts: string[] = []
  if (spec.author) metaParts.push(`作者：${spec.author}`)
  metaParts.push(`日期：${new Date().toLocaleDateString('zh-CN')}`)
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [makeRun(metaParts.join('  ·  '), { color: MUTED, size: 18 })]
    })
  )

  children.push(
    new Paragraph({
      spacing: { after: 240 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 8, color: PRIMARY, space: 6 }
      },
      children: []
    })
  )

  for (const section of spec.sections) {
    if (section.heading) {
      const level = section.level ?? 1
      children.push(
        new Paragraph({
          heading: HEADING_LEVELS[level],
          spacing: { before: 280, after: 140 },
          children: [
            makeRun(section.heading, {
              bold: true,
              color: PRIMARY,
              size: level === 1 ? 30 : level === 2 ? 26 : 23
            })
          ]
        })
      )
    }

    for (const text of section.paragraphs ?? []) {
      children.push(
        new Paragraph({
          spacing: { after: 140, line: 360, lineRule: LineRuleType.AUTO },
          children: [makeRun(text)]
        })
      )
    }

    for (const item of section.bullets ?? []) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 80, line: 340, lineRule: LineRuleType.AUTO },
          children: [makeRun(item)]
        })
      )
    }

    if (section.callout) {
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: CALLOUT_BG },
          border: {
            left: { style: BorderStyle.SINGLE, size: 24, color: PRIMARY, space: 8 }
          },
          indent: { left: 120 },
          spacing: { before: 120, after: 160, line: 340, lineRule: LineRuleType.AUTO },
          children: [makeRun(section.callout, { color: '1E3A8A', size: 21 })]
        })
      )
    }

    if ((section.tableHeaders?.length ?? 0) > 0 || (section.tableRows?.length ?? 0) > 0) {
      children.push(buildTable(section))
    }
  }

  const doc = new Document({
    creator: spec.author || 'MoMo Studio',
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 22, color: TEXT }
        }
      }
    },
    sections: [{ children }]
  })

  const buffer = await Packer.toBuffer(doc)
  await fs.writeFile(finalPath, buffer)

  return { outputPath: finalPath, sectionCount: spec.sections.length }
}
