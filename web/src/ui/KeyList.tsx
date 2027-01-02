import { back, push, top } from './nav.ts'
import { Header } from './parts.tsx'

/** How Undo's key is written on this computer. */
export const UNDO = /Mac|iP/.test(navigator.platform) ? '⌘ Z' : 'Ctrl Z'

const groups: [string, ...[string, string][]][] = [
  ['Anywhere', ['j  k', 'Next or previous post'], ['J  K', 'Next or previous source with something new'], ['b', 'Back to what was skipped'], ['1', 'Catch up'], ['2', 'Read later'], ['m', 'Options for the source'], ['r', 'Refresh all'], ['a', 'Sort by name, or the newest first'], ['e', 'All sources, or only what’s new'], ['p', 'Play or pause'], ['[  ]', 'Back or on in what plays'], ['<  >', 'Slower or faster'], ['q', 'What plays next'], [UNDO, 'Undo'], ['Esc', 'Back, in the end to the list'], ['?', 'This list']],
  ['On a post', ['Enter', 'Open or fold it'], ['o', 'Open what its title leads to'], ['s', 'Save to Read later, or remove'], ['l', 'Listen later'], ['u', 'Mark unread from there on'], ['g', 'From Read later, go to its source'], ['v', 'In Read later, what led to it']],
  ['In the list', ['↑  ↓', 'Move'], ['Home  End', 'First or last'], ['Enter', 'Open'], ['→', 'Mark read, or unfold'], ['←', 'Back to unread, or fold'], ['x', 'Select']],
  ['In what plays next', ['↑  ↓', 'Move'], ['Enter', 'Play it now'], ['Shift ↑  ↓', 'Move it up or down'], ['x', 'Remove']],
  ['On a picture', ['+  −', 'Closer or farther'], ['0', 'All of it'], ['←  →  ↑  ↓', 'Move, once it’s closer'], ['Enter', 'Show or hide what it says'], ['o', 'Open the original']],
  ['In Catch up', ['→', 'Mark read'], ['←', 'Skip'], ['↑  ↓', 'Move through headlines'], ['Enter', 'Open']],
]

const view = () => (
  <div class="screen">
    <Header title="Keys" />
    <div class="scroll form">
      <div class="keys">
        {groups.map(([where, ...rows]) => (
          <section key={where}><h2>{where}</h2><dl>{rows.map(([key, does]) => <div key={key}><dt>{key}</dt><dd>{does}</dd></div>)}</dl></section>
        ))}
      </div>
    </div>
  </div>
)

/** Opens the list of keys, or closes it if that's what's open. */
export const showKeys = () => (top()?.view === view ? back() : push(view, { aside: true }))
