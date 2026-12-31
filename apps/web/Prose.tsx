import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import katex from 'katex'
import { parseInline, parseMarkup, type Block, type Inline } from '../../core/markup.ts'

function Formula({ text, display = false }: { text: string; display?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const target = ref.current!
    try {
      katex.render(text, target, {
        output: 'mathml',
        displayMode: display,
        throwOnError: false,
        trust: false,
        maxExpand: 200,
        maxSize: 20,
        strict: 'ignore',
      })
      if (!target.querySelector('math')) target.textContent = text
    } catch {
      target.textContent = text
    }
  }, [text, display])
  return <span ref={ref} className="formula" />
}

function ScrollBox({ children, label }: { children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current!
    function check() {
      setOverflow(node.scrollWidth > node.clientWidth)
    }
    const observer = new ResizeObserver(check)
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    check()
    return () => observer.disconnect()
  }, [children])
  return (
    <div
      className="prose-scroll"
      ref={ref}
      role={overflow ? 'region' : undefined}
      aria-label={overflow ? label : undefined}
      tabIndex={overflow ? 0 : undefined}
    >
      {children}
    </div>
  )
}

function spans(nodes: Inline[], highlight?: string): ReactNode {
  return nodes.map((node, i) => {
    if (node.type === 'break') return <br key={i} />
    if ('children' in node) {
      const Tag = node.type
      return <Tag key={i}>{spans(node.children, highlight)}</Tag>
    }
    if (node.type === 'math') return <Formula key={i} text={node.text} />
    if (node.type === 'code') return <code key={i}>{node.text}</code>
    const at = highlight ? node.text.indexOf(highlight) : -1
    return highlight && at >= 0 ? (
      <span key={i}>
        {node.text.slice(0, at)}
        <u>{highlight}</u>
        {node.text.slice(at + highlight.length)}
      </span>
    ) : (
      node.text
    )
  })
}

function block(node: Block, key: number, highlight?: string): ReactNode {
  switch (node.type) {
    case 'details':
      return (
        <details key={key}>
          <summary>{spans(node.summary, highlight)}</summary>
          {node.blocks.map((child, i) => block(child, i, highlight))}
        </details>
      )
    case 'paragraph':
      return <p key={key}>{spans(node.children, highlight)}</p>
    case 'heading': {
      const Heading = (['h3', 'h4', 'h5', 'h6'] as const)[node.level - 1]!
      return <Heading key={key}>{spans(node.children, highlight)}</Heading>
    }
    case 'quote':
      return <blockquote key={key}>{spans(node.children, highlight)}</blockquote>
    case 'math':
      return (
        <ScrollBox key={key} label="수식">
          <Formula text={node.text} display />
        </ScrollBox>
      )
    case 'code':
      return (
        <ScrollBox key={key} label="코드">
          <pre>
            <code>{node.text}</code>
          </pre>
        </ScrollBox>
      )
    case 'list': {
      const List = node.ordered ? 'ol' : 'ul'
      return (
        <List key={key} start={node.ordered ? node.start : undefined}>
          {node.items.map((item, i) => (
            <li key={i}>
              {spans(item.children, highlight)}
              {item.nested && block(item.nested, i, highlight)}
            </li>
          ))}
        </List>
      )
    }
    case 'table':
      return (
        <ScrollBox key={key} label="표">
          <table>
            <thead>
              <tr>
                {node.rows[0]!.map((cell, i) => (
                  <th key={i} scope="col">
                    {spans(cell, highlight)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {node.rows.slice(1).map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>{spans(cell, highlight)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      )
  }
}

export function Prose({
  text,
  inline,
  className = '',
  highlight,
}: {
  text: string
  inline?: boolean
  className?: string
  highlight?: string | undefined
}) {
  if (inline)
    return <span className={'prose ' + className}>{spans(parseInline(text), highlight)}</span>
  return (
    <div className={'prose ' + className}>
      {parseMarkup(text).map((node, i) => block(node, i, highlight))}
    </div>
  )
}
