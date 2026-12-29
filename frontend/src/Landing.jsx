import { Link } from "react-router-dom";
import "./Landing.css";

const agents = [
  ["Fundamentals", "Profitability and financial health, compared with a peer."],
  ["Technicals", "SMA, EMA, RSI, MACD and volatility on a price chart."],
  ["News sentiment", "What recent headlines say about the company."],
  ["Risk", "What could go wrong, set out before you decide."],
];

export default function Landing() {
  return (
    <div className="lp">
      <header className="lp-nav">
        <span className="lp-logo">EquityLens</span>
        <nav>
          <Link to="/login" className="lp-btn lp-ghost">Sign in</Link>
          <Link to="/register" className="lp-btn lp-solid">Create account</Link>
        </nav>
      </header>

      <main className="lp-hero">
        <h1>One stock. Four agents. One report.</h1>
        <p>
          Pick a company and EquityLens studies it from four sides, then puts
          the findings in a report you can download.
        </p>
        <Link to="/register" className="lp-btn lp-solid lp-big">Start researching</Link>

        <ul className="lp-agents">
          {agents.map(([name, text]) => (
            <li key={name}>
              <h2>{name}</h2>
              <p>{text}</p>
            </li>
          ))}
        </ul>
      </main>

      <svg className="lp-chart" viewBox="0 0 1200 220" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 190 L90 170 L170 180 L260 135 L340 150 L430 112 L520 128 L610 90 L700 108 L790 70 L880 92 L970 50 L1060 62 L1130 30 L1200 42" />
      </svg>

      <footer className="lp-foot">For learning and research. Not investment advice.</footer>
    </div>
  );
}
