import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./ResearchReport.css";

const idFor = (heading) => "report-" + heading.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function heading({ children }) {
  return <h2 id={idFor(String(children))}>{children}</h2>;
}

function sourceLink({ href, children }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

function reportImage({ src, alt }) {
  return <img src={src} alt={alt || "Report chart"} className="my-4 h-auto max-w-full rounded-lg border border-slate-200" />;
}

export default function ResearchReport({ report, onClose, onDownload }) {
  const closeButton = useRef(null);
  useEffect(() => {
    const root = document.getElementById("root");
    const previousFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    const wasInert = root.inert;
    root.inert = true;
    document.body.style.overflow = "hidden";
    closeButton.current.focus();
    return () => {
      root.inert = wasInert;
      document.body.style.overflow = overflow;
      previousFocus?.focus();
    };
  }, []);

  const headings = [...report.content.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim());
  return createPortal(
    <div className="research-preview fixed inset-0 z-50 overflow-auto bg-slate-100" role="dialog"
      aria-modal="true" aria-label={`Research report for ${report.task.ticker}`}
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-5 py-3 text-sm">
          <strong className="mr-auto">{report.task.ticker} · Research report</strong>
          <button className="text-blue-700 hover:underline" onClick={onDownload}>Download Markdown</button>
          <button className="rounded-lg bg-blue-600 px-3 py-2 text-white" onClick={() => window.print()}>Print / Save as PDF</button>
          <button ref={closeButton} className="rounded-lg border px-3 py-2" onClick={onClose}>Close</button>
        </div>
      </header>
      <div className="mx-auto grid max-w-5xl items-start gap-5 px-3 py-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Report sections" className="space-y-3 px-2 text-sm text-slate-700 lg:sticky lg:top-24">
          {headings.map((title) => (
            <button className="block text-left hover:text-blue-700 hover:underline" key={title}
              onClick={() => document.getElementById(idFor(title))?.scrollIntoView()}>{title}</button>
          ))}
        </nav>
        <article className="research-document min-w-0 rounded-xl bg-white p-5 shadow sm:p-9">
          <Markdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={(url) => url} components={{ h2: heading, a: sourceLink, img: reportImage }}>
            {report.content}
          </Markdown>
        </article>
      </div>
    </div>,
    document.body,
  );
}
