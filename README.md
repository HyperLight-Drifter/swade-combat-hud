# SWADE Action Bar

**AI disclosure:** The development of this module was assisted by Claude and ChatGPT.

SWADE Action Bar is a quality-of-life HUD module for Foundry VTT, designed to make Pathfinder for Savage Worlds more fluid at the table. Inspired by classic CRPGs, it was designed with simplicity, gameplay flow and the number of clicks in mind. These priorities can sometimes clash, and I have tried to find the right balance between them.

## Features

- **Action-first targeting.** Choose what you want to do, then click the tokens on the map or an empty space. Double-click to perform the action. There is no need to enter a separate targeting mode beforehand.
- **A compact, unobtrusive interface.** Traits, Combat, Powers, Abilities, Test, Support and Inventory open contextual panels with relevant actions and modifiers. Choose a category on the left, select the details on the right, select your targets or position a template, double-click and check the chat. No persistent floating windows!
- **Interactive area templates.** Custom templates follow your cursor and, where appropriate, originate from the acting token. Affected tokens are selected automatically. Individual targets can be excluded when applicable, such as when using the Selective power modifier. Templates for instantaneous effects disappear after resolution without requiring manual deletion.
- **Intuitive multi-target attacks.** When using Frenzy, Rate of Fire and similar mechanics, double-click to roll first. The rolled dice appear on your cursor, ready to be assigned to targets by clicking their tokens.
- **Contextual prompts.** Resistance rolls, opposed rolls, Soak, recovery and power maintenance prompt the responsible player or GM whenever a decision is needed. Rerolls allow you to adjust your modifiers before spending a Benny.
- **A redesigned hotbar.** Drag frequently used weapons, powers, maneuvers, abilities or items into dedicated shortcut slots for each character. They follow the same interaction pattern as the ordinary action menus.

## Compatibility

Developed for Foundry VTT 14 and SWADE 6.0.4, specifically for **Pathfinder for Savage Worlds**. Compatibility with other Savage Worlds settings is incidental rather than intentional.

So far, I own the Core Rules and Bestiary 1 modules, so development has focused on these two. The Magus is also supported because I manually recreated the class for use in our group. Magus is cool. We all know that.

You will, of course, need the official Foundry content modules for the corresponding Pathfinder content. Advanced Player's Guide 1, Advanced Player's Guide 2 and Bestiary 2 have not been specifically reviewed, and Bestiary 1 has not yet undergone a complete creature-by-creature automation review.

The module is heavily inspired by Better Rolls 2. I extensively referenced its automation and modeled many solutions on its approach. I owe its developers a huge thanks for their ideas and work.

**Nevertheless, SWADE Action Bar is designed to work independently of Better Rolls 2. Please disable Better Rolls 2 when using this module.**

SWADE Action Bar is still in development. Unusual rule interactions, custom content and some special abilities may require manual resolution.

## Getting started

Install and enable SWADE Action Bar in your SWADE world, select a token and choose an action from the bar. Select any relevant modifiers and targets, then double-click on the map to roll.

## License and acknowledgements

The proposed license for the public release of SWADE Action Bar is the [GNU General Public License, version 3 (GPL-3.0)](https://www.gnu.org/licenses/gpl-3.0.html).

With thanks to:

- [Better Rolls 2 for SWADE](https://github.com/ddbrown30/betteroll-swade), by Javier Rivera, Dan Brown and its contributors. Its automation approaches and implementation were important development references. Better Rolls 2 is licensed under GPL-3.0.
- The [SWADE system for Foundry VTT](https://gitlab.com/peginc/swade) and its contributors, whose system and native automation provide the foundation for the Action Bar. The system's source code is licensed under Apache-2.0.

To be clear, neither of these development teams worked on this module, but I have certainly benefited from their hard work.

SWADE Action Bar is an independent community project, not an official product of Pinnacle Entertainment Group, Paizo or Foundry Gaming. Savage Worlds, Pathfinder and Foundry VTT are trademarks of their respective owners. Associated proprietary content remains subject to its own licensing terms. Official artwork and compendium packs are not redistributed with this module.
