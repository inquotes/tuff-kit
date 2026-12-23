import type { Feature, Writing } from '../../node/publication/guidance.ts';
import { usageQuestion } from '../../node/publication/playerGuide.ts';

export type PageType = 'architectural' | 'technical' | 'both';

function clearEmptyHidden(writing:Writing) {
  if (writing.hidden && !Object.keys(writing.hidden).length) delete writing.hidden;
}

export function hideExplore(writing:Writing) {
  if (writing.page.explore?.length) {
    const hidden = writing.hidden ??= {};
    hidden.explore = writing.page.explore;
    if (writing.autoExplore !== undefined) hidden.autoExplore = writing.autoExplore;
  }
  delete writing.page.explore;
  writing.autoExplore = false;
}

export function showExplore(writing:Writing, first?:Feature) {
  if (writing.hidden?.explore?.length) {
    writing.page.explore = writing.hidden.explore;
    if (writing.hidden.autoExplore === undefined) delete writing.autoExplore;
    else writing.autoExplore = writing.hidden.autoExplore;
    delete writing.hidden.autoExplore;
    delete writing.hidden.explore;
    clearEmptyHidden(writing);
  } else if (first) writing.page.explore = [first];
}

export function setUsage(writing:Writing, visible:boolean) {
  const {page,evidence} = writing;
  if (!visible) {
    if (page.usage) {
      const hidden = writing.hidden ??= {};
      hidden.usage = page.usage;
      delete page.usage;
      if (evidence.questions.includes(usageQuestion)) {
        hidden.usageQuestion = true;
        evidence.questions = evidence.questions.filter(q => q !== usageQuestion);
      }
    }
    page.archetypes = ['architectural'];
    return;
  }
  page.usage ??= writing.hidden?.usage ?? {text:''};
  if (writing.hidden) {
    if (writing.hidden.usageQuestion && !evidence.questions.includes(usageQuestion)) evidence.questions.push(usageQuestion);
    delete writing.hidden.usage;
    delete writing.hidden.usageQuestion;
    clearEmptyHidden(writing);
  }
  if (page.archetypes.includes('technical')) {
    const verification = page.usage.verification ??= {
      inGame:'pending', summary:'Gameplay pending', evidence:'Operation has not been verified in game.',
    };
    if (verification.inGame !== 'tested') evidence.gaps ||= verification.evidence;
  }
}

export function setPageType(writing:Writing, type:PageType) {
  if (type === 'architectural') {
    setUsage(writing,false);
    return;
  }
  writing.page.archetypes = type === 'both' ? ['architectural','technical'] : ['technical'];
  setUsage(writing,true);
}
