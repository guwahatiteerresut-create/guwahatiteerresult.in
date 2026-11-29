/* language: JavaScript, file: assets/js/config.js
   One draw only: Guwahati Teer. Timings are 24h IST strings.
   Every page reads from this file — change a time here and the whole site follows. */

window.SITE = {
  domain: 'guwahatiteerresult.in',
  brand: 'Guwahati Teer Result',
  tagline: 'First and second round numbers, published the minute the draw closes.',
  email: 'contact@guwahatiteerresult.in',

  teer: {
    id: 'guwahati',
    name: 'Guwahati Teer',
    rounds: ['16:00', '17:00'],   /* 4:00 PM and 5:00 PM IST */
    targets: ['07', '18', '29', '30', '41', '52', '63', '74', '85', '96']
  },

  nav: [
    { label: 'Results', href: 'index.html' },
    { label: 'Old results', href: 'history.html' },
    { label: 'Target', href: 'target-numbers.html' },
    { label: 'About', href: 'about.html' },
    { label: 'Contact', href: 'contact.html' }
  ],

  faq: [
    {
      q: 'What time is the Guwahati Teer result declared?',
      a: 'The first round is drawn at 4:00 PM and the second round at 5:00 PM, Indian Standard Time. Numbers are posted here within a couple of minutes of the count closing.'
    },
    {
      q: 'How are the winning numbers decided?',
      a: 'Fifty archers shoot at a target in two rounds. In each round the number of arrows that hit is counted, and the last two digits of that total become the result. A total of 1,834 gives 34.'
    },
    {
      q: 'Where do these results come from?',
      a: 'They are recorded by this site as each round closes and published from our own database. Nothing is scraped or copied from another results page.'
    },
    {
      q: 'Do you publish results on Sundays?',
      a: 'No draw is held on Sundays, so no new numbers appear. Holiday draws follow the authority announcement.'
    },
    {
      q: 'Why does a round show a dash?',
      a: 'The dash means that round has not been counted yet. It fills in the moment the number is entered, usually within minutes of the draw closing.'
    }
  ]
};
