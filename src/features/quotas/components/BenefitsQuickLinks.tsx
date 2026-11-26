import { ExternalLink, HardDrive, Layers, Sparkles, Terminal } from 'lucide-react'
import type { GoogleBenefitLink } from '../quotasModel'
import { GOOGLE_AI_PRO_BENEFIT_LINKS } from '../quotasModel'

export interface BenefitsQuickLinksProps {
  onOpenUrl: (url: string, title: string) => void
}

function benefitIcon(id: string) {
  switch (id) {
    case 'google-one-storage': return <HardDrive size={14} />
    case 'google-colab': return <Terminal size={14} />
    case 'gemini-web': return <Sparkles size={14} />
    default: return <Layers size={14} />
  }
}

/** 暂未开放公开 API 的 Google AI Pro 福利：提供清晰说明与官方页面快捷入口。 */
export function BenefitsQuickLinks({ onOpenUrl }: BenefitsQuickLinksProps) {
  return (
    <section className="quotas-benefits-section" aria-label="Google AI Pro 其余福利快捷入口">
      <div className="quotas-section-head">
        <div>
          <h2>Google AI Pro 其余福利</h2>
          <p>以下项目暂无官方公开用量 API（第一阶段暂不自动拉取），可一键打开对应官方页面查看。</p>
        </div>
      </div>
      <div className="quotas-benefits-grid">
        {GOOGLE_AI_PRO_BENEFIT_LINKS.map((item: GoogleBenefitLink) => (
          <button
            key={item.id}
            type="button"
            className="quota-benefit-card"
            onClick={() => onOpenUrl(item.url, item.title)}
          >
            <div className="quota-benefit-top">
              <span className="quota-benefit-icon">{benefitIcon(item.id)}</span>
              <span className="quota-benefit-category">{item.category}</span>
              <span className="quota-benefit-status">{item.statusText}</span>
            </div>
            <strong className="quota-benefit-title">
              <span>{item.title}</span>
              <ExternalLink size={12} />
            </strong>
            <p className="quota-benefit-desc">{item.description}</p>
          </button>
        ))}
      </div>
    </section>
  )
}
