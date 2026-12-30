import { plainText, type Block } from './markdown';

/**
 * Question and answer pairs from a visible "## FAQ" section: each "###" heading
 * is a question and the blocks under it are the answer. Structured data is built
 * from this, so it can only say what the page shows.
 */
export function faqFromBlocks(blocks: Block[]): { question: string; answer: string }[] {
  const out: { question: string; answer: string }[] = [];
  let inFaq = false;
  let current: { question: string; parts: Block[] } | null = null;
  const close = () => {
    const answer = current ? plainText(current.parts).trim() : '';
    if (current && answer) out.push({ question: current.question, answer });
    current = null;
  };
  for (const b of blocks) {
    if (b.t === 'h' && b.level === 2) {
      close();
      inFaq = /^(faq|frequently asked questions)$/i.test(plainText([b]).trim());
    } else if (inFaq && b.t === 'h' && b.level === 3) {
      close();
      current = { question: plainText([b]).trim(), parts: [] };
    } else {
      current?.parts.push(b);
    }
  }
  close();
  return out;
}
