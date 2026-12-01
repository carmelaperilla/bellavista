/* ==========================================================
   Bella Vista - details.js
   "Learn more" popup for rooms and the Event Hall.
   Needs: css/details.css  and the room cards in index.html

   HOW TO EDIT:
   1. Change the text in SECTION 1 (room types) or SECTION 2.
   2. Photos live in /images (use the name without ".jpg").
   ========================================================== */

(function () {

  /* ========================================================
     SECTION 1 - SHARED INFO FOR EACH ROOM TYPE
     ======================================================== */

  var STANDARD = {
    type: 'Standard Room',
    desc: 'A restful, elegantly appointed room with natural timber accents, '
        + 'soft linens and views of the foothills. A peaceful base for '
        + 'couples, friends and small families.',
    facts: [
      '2–3 guests',
      'Free Wi-Fi',
      'Air-conditioned',
      'Private bathroom'
    ],
    amenities: [
      'Air-conditioning',
      'Private bathroom',
      'Hot & cold shower',
      'Free Wi-Fi',
      'Flat-screen TV',
      'Complimentary toiletries',
      'Fresh towels & linens',
      'Mountain & garden views'
    ],
    inclusions: [
      'Access to the infinity pool',
      'Free parking',
      'Daily housekeeping',
      'Warm Filipino hospitality'
    ],
    rate: '<b class="big">%RATE%</b> / night<br>'
        + 'Good for 2 guests · +%EXTRA% for a 3rd guest'
  };

  var FAMILY = {
    type: 'Family Room',
    desc: 'Generous space for the whole family, with room to rest, gather '
        + 'and unwind together. Wake up to fresh mountain air and step out '
        + 'to the pool and gardens.',
    facts: [
      '4–5 guests',
      'Free Wi-Fi',
      'Air-conditioned',
      'Spacious layout'
    ],
    amenities: [
      'Air-conditioning',
      'Private bathroom with bathtub',
      'Hot & cold shower',
      'Free Wi-Fi',
      'Flat-screen TV',
      'Extra beds / family bedding',
      'Complimentary toiletries',
      'Mountain & garden views'
    ],
    inclusions: [
      'Access to the infinity pool',
      'Free parking',
      'Daily housekeeping',
      'Covers up to 5 guests'
    ],
    rate: '<b class="big">%RATE%</b> / night<br>'
        + 'Covers up to 5 guests'
  };

  /* Shows the current rate from the server (the owner can change it in the admin portal) */
  function liveRate(text, unit) {
    if (typeof rateOf !== 'function') {
      return text.replace(/%RATE%/g, '').replace(/%EXTRA%/g, '');
    }
    return text.replace(/%RATE%/g, f(rateOf(unit))).replace(/%EXTRA%/g, f(extraOf(unit)));
  }

  /* Copies a base object and adds/overrides fields */
  function extend(base, extra) {
    var result = {};
    var key;

    for (key in base) {
      result[key] = base[key];
    }
    for (key in extra) {
      result[key] = extra[key];
    }
    return result;
  }

  /* ========================================================
     SECTION 2 - EACH UNIT
     The key must match the data-unit name in index.html
     ======================================================== */

  var UNITS = {

    'Amethyst': extend(STANDARD, {
      tagline: 'Standard Room with a mountain view',
      images: ['rm1', 'bath9', 'bath3']
    }),

    'Emerald': extend(STANDARD, {
      tagline: 'Standard Room with a garden view',
      images: ['rm2', 'bath8', 'bath4']
    }),

    'Sapphire': extend(STANDARD, {
      tagline: 'Standard Room, calm and cozy',
      images: ['rm3', 'bath7', 'bath5']
    }),

    'Diamond': extend(FAMILY, {
      tagline: 'Family Room for up to 5 guests',
      images: ['rm6', 'lounge1', 'bathtub']
    }),

    'Ruby': extend(FAMILY, {
      tagline: 'Family Room for up to 5 guests',
      images: ['rm4', 'lounge2', 'bath6']
    }),

    'Opal': extend(FAMILY, {
      tagline: 'Family Room for up to 5 guests',
      images: ['rm5', 'lounge3', 'bath2']
    }),

    'Event Hall': {
      type: 'Event Hall',
      tagline: 'Intimate celebrations framed by tropical gardens',
      desc: 'Our Event Hall hosts intimate celebrations, family gatherings '
          + 'and corporate events, framed by tropical gardens and open '
          + 'timber architecture. Host a birthday, reunion, christening, '
          + 'team-building or business meeting with the foothills as your '
          + 'backdrop.',
      facts: [
        'Fits up to 40 guests',
        '₱15,000 per night',
        'Check-in 2:00 PM · Check-out 12:00 NN',
        'Weddings · Meetings · Parties'
      ],
      amenities: [
        'Tables & chairs',
        'Sound system / microphone',
        'Lighting',
        'Garden access',
        'Free parking',
        'Restrooms',
        'Nearby pool & lobby lounge',
        'On-site assistance'
      ],
      inclusions: [
        'Venue use for your booked nights',
        'Choose your event type when booking',
        'Add a room for your guests, if you like',
        'Basic setup of tables & chairs',
        'Coordination with our team'
      ],
      rate: '<b class="big">%RATE%</b> per night<br>'
          + '30 guests included · maximum 40 guests<br>'
          + '+%EXTRA% per extra guest beyond 30<br>'
          + 'Check-in 2:00 PM · Check-out 12:00 NN.',
      images: ['event', 'lobby', 'restau1', 'pool1']
    },

    /* ----------------------------------------------------------
       DINING & LEISURE (facilities). EDIT THE HOURS AND DETAILS HERE.
       facility: true  -> no "Book this room" button, different headings
       ---------------------------------------------------------- */

    'Lobby Lounge': {
      facility: true,
      type: 'Lounge',
      tagline: 'Open-air and unhurried',
      desc: 'An open-air lounge under timber beams, surrounded by tropical plants. '
          + 'A relaxed place to meet, read, wait for your ride or simply take in '
          + 'the fresh mountain air.',
      facts: ['Open-air', 'Timber beams', 'Tropical plants'],
      amenities: [
        'Open-air seating',
        'Timber-beam ceiling',
        'Surrounded by tropical plants',
        'Photo-worthy corners'
      ],
      inclusions: [
        'Meeting friends and family',
        'Morning coffee and quiet time',
        'Waiting for check-in or a ride'
      ],
      rate: '<b class="big">Open daily</b><br>6:00 AM – 10:00 PM<br>Free to enjoy for all guests',
      notes: [
        'Open Monday to Sunday',
        'Order from the restaurant menu with room service if you are checked in.'
      ],
      images: ['lobby', 'hotel']
    },

    'Restaurant': {
      facility: true,
      type: 'Restaurant',
      tagline: 'An airy pavilion by the pool and gardens',
      desc: 'Dine in an airy pavilion that opens to the pool and gardens. Start '
          + 'the morning with a Filipino breakfast and end the day with a '
          + 'relaxed meal with family and friends.',
      facts: ['Airy pavilion', 'Pool & garden views', 'Breakfast · Lunch · Dinner'],
      amenities: [
        'Open-air pavilion dining',
        'Views of the pool and gardens',
        'Filipino favorites and comfort food',
        'Breakfast, lunch and dinner',
        'Room service for checked-in guests'
      ],
      inclusions: [
        'Family meals',
        'Couples and small groups',
        'Guests of our events'
      ],
      rate: '<b class="big">Open daily</b><br>6:00 AM – 9:00 PM<br>Menu prices are shown when you order',
      notes: [
        'Open Monday to Sunday',
        'Staying with us? Order to your room from the Room Service page once you are checked in.'
      ],
      images: ['restau1', 'pool', 'lobby']
    },

    'Infinity Pool': {
      facility: true,
      type: 'Pool',
      tagline: 'Unwind above the treetops',
      desc: 'Unwind above the treetops with sweeping mountain views. Swim, float '
          + 'or lounge by the edge as the foothills change colour through the day.',
      facts: ['Infinity edge', 'Mountain views', 'Included for room guests'],
      amenities: [
        'Infinity-edge pool',
        'Sweeping mountain and treetop views',
        'Poolside lounging',
        'Next to the restaurant pavilion'
      ],
      inclusions: [
        'Families and friends',
        'Sunrise and sunset swims',
        'Relaxing after an event'
      ],
      rate: '<b class="big">Open daily</b><br>7:00 AM – 9:00 PM<br>Pool access is included with your room',
      notes: [
        'Open Monday to Sunday',
        'See Policies & Terms for house rules.'
      ],
      images: ['pool1', 'pool', 'pool2', 'firepit']
    }
  };

  /* "Good to know" notes shown on every popup */
  var NOTES = [
    'Check-in 2:00 PM · Check-out 12:00 NN',
    'Open Monday to Sunday',
    'Your room number and floor are assigned once your booking is confirmed.',
    'See Policies & Terms for cancellation and downpayment details.'
  ];

  /* ========================================================
     SECTION 3 - BUILD THE POPUP (runs once)
     ======================================================== */

  var modal = document.createElement('div');
  modal.className = 'dm';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  modal.innerHTML =
      '<div class="dm-box">'
    +   '<button class="dm-x" aria-label="Close">×</button>'
    +   '<div class="dm-main">'
    +     '<img id="dm-photo" alt="">'
    +     '<button class="dm-nav dm-prev" aria-label="Previous">‹</button>'
    +     '<button class="dm-nav dm-next" aria-label="Next">›</button>'
    +   '</div>'
    +   '<div class="dm-thumbs" id="dm-thumbs"></div>'
    +   '<div class="dm-body" id="dm-body"></div>'
    + '</div>';

  document.body.appendChild(modal);

  var current = null;      // data of the unit that is open
  var currentName = '';    // name of the unit that is open
  var photoIndex = 0;      // which photo is showing

  /* ========================================================
     SECTION 4 - HELPER FUNCTIONS
     ======================================================== */

  /* Turns ['a','b'] into <li>a</li><li>b</li> */
  function makeList(items) {
    return items.map(function (item) {
      return '<li>' + item + '</li>';
    }).join('');
  }

  /* A photo is either a name in /images ('rm1') or a full path chosen by staff ('uploads/rooms/x.jpg') */
  function photoSrc(n) {
    return n.indexOf('/') > -1 ? n : 'images/' + n + '.jpg';
  }

  /* Texts and photos the hotel edited in the admin portal replace the built-in ones */
  function withEdits(name) {
    var base = UNITS[name];
    var o = (typeof CFG !== 'undefined' && CFG.info) ? CFG.info[name] : null;
    var out;
    var safe = function (t) {
      return typeof esc === 'function' ? esc(t) : t;
    };

    if (!base || !o) {
      return base;
    }
    out = extend(base, {});
    if (o.tagline) { out.tagline = safe(o.tagline); }
    if (o.desc) { out.desc = safe(o.desc); }
    if (o.amenities && o.amenities.length) { out.amenities = o.amenities.map(safe); }
    if (o.photos && o.photos.length) { out.images = o.photos; }
    return out;
  }

  /* Shows photo number "i" (loops around at both ends) */
  function showPhoto(i) {
    var total = current.images.length;
    var photo = document.getElementById('dm-photo');
    var thumbs = document.querySelectorAll('#dm-thumbs img');

    photoIndex = (i + total) % total;
    photo.src = photoSrc(current.images[photoIndex]);
    photo.parentNode.style.setProperty('--dm-bg', 'url(' + photoSrc(current.images[photoIndex]) + ')');
    photo.alt = currentName;

    thumbs.forEach(function (thumb, n) {
      thumb.className = (n === photoIndex) ? 'on' : '';
    });
  }

  function closePopup() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }

  /* Closes the popup and fills the booking form with this unit */
  function bookUnit(name) {
    var dropdowns = ['un', 'hun'];
    var bookSection = document.getElementById('book');

    closePopup();
    if (bookSection) {
      bookSection.hidden = false;
    }

    dropdowns.forEach(function (id) {
      var select = document.getElementById(id);

      if (select && name) {
        select.value = name;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    if (bookSection) {
      bookSection.scrollIntoView({ behavior: 'smooth' });
    }
  }

  /* ========================================================
     SECTION 5 - OPEN THE POPUP
     ======================================================== */

  function openPopup(name, onBook) {
    var isEvent = (name === 'Event Hall');
    var thumbsHtml = '';
    var isFac;
    var factsHtml = '';

    current = withEdits(name);
    if (!current) {
      return;
    }
    currentName = name;
    isFac = !!current.facility;

    /* thumbnails */
    current.images.forEach(function (img, i) {
      thumbsHtml += '<img src="' + photoSrc(img) + '" alt="" data-i="' + i + '">';
    });
    document.getElementById('dm-thumbs').innerHTML = thumbsHtml;

    /* quick-fact chips */
    current.facts.forEach(function (fact) {
      factsHtml += '<span>' + fact + '</span>';
    });

    /* text area */
    document.getElementById('dm-body').innerHTML =
        '<h2>' + uName(name) + '</h2>'
      + '<p class="dm-tag">' + current.type + ' · ' + current.tagline + '</p>'
      + '<div class="dm-facts">' + factsHtml + '</div>'
      + '<p>' + current.desc + '</p>'
      + '<div class="dm-cols">'
      +   '<div>'
      +     '<h4>' + (isFac ? 'Highlights' : isEvent ? 'Facilities' : 'Room features') + '</h4>'
      +     '<ul>' + makeList(current.amenities) + '</ul>'
      +     '<h4>' + (isFac ? 'Perfect for' : 'Inclusions') + '</h4>'
      +     '<ul>' + makeList(current.inclusions) + '</ul>'
      +   '</div>'
      +   '<div>'
      +     '<h4>' + (isFac ? 'Hours & details' : 'Rates') + '</h4>'
      +     '<div class="dm-rate">' + liveRate(current.rate, name) + '</div>'
      +     '<h4>Good to know</h4>'
      +     '<ul class="one-col">' + makeList(current.notes || NOTES) + '</ul>'
      +   '</div>'
      + '</div>'
      + '<div class="dm-act">'
      +   '<button class="btn" id="dm-book">'
      +     (isFac ? 'Plan your stay' : isEvent ? 'Book the Event Hall' : 'Book this room')
      +   '</button>'
      +   '<button class="btn o" id="dm-close">Close</button>'
      + '</div>';

    document.getElementById('dm-book').onclick = function () {
      if (typeof onBook === 'function') {   // opened from the Smart Booking Assistant: book exactly what it recommended
        closePopup();
        onBook();
        return;
      }
      bookUnit(isFac ? null : name);   // facilities: just go to the booking form
    };
    document.getElementById('dm-close').onclick = closePopup;

    showPhoto(0);
    modal.classList.add('open');
    modal.scrollTop = 0;
    document.body.style.overflow = 'hidden';
  }

  /* The Smart Booking Assistant calls this to show a room before booking it */
  window.openRoomDetails = openPopup;

  /* ========================================================
     SECTION 6 - CLICKS AND KEYBOARD
     ======================================================== */

  modal.addEventListener('click', function (e) {
    var target = e.target;

    if (target === modal || target.classList.contains('dm-x')) {
      closePopup();
    }
    if (target.classList.contains('dm-prev')) {
      showPhoto(photoIndex - 1);
    }
    if (target.classList.contains('dm-next')) {
      showPhoto(photoIndex + 1);
    }
    if (target.dataset && target.dataset.i) {
      showPhoto(Number(target.dataset.i));
    }
  });

  document.addEventListener('keydown', function (e) {
    if (!modal.classList.contains('open')) {
      return;
    }
    if (e.key === 'Escape') {
      closePopup();
    }
    if (e.key === 'ArrowLeft') {
      showPhoto(photoIndex - 1);
    }
    if (e.key === 'ArrowRight') {
      showPhoto(photoIndex + 1);
    }
  });

  /* ========================================================
     SECTION 7 - ADD "LEARN MORE" BUTTONS TO THE CARDS
     ======================================================== */

  function addLearnMore(card, name) {
    var bookBtn = card.querySelector('[data-unit]');
    var photo = card.querySelector('img');
    var learnBtn;

    if (!bookBtn || card.querySelector('.learn')) {
      return;
    }

    learnBtn = document.createElement('button');
    learnBtn.type = 'button';
    learnBtn.className = 'learn';
    learnBtn.textContent = 'Learn more';
    learnBtn.onclick = function () {
      openPopup(name);
    };
    // Event Hall button row: Learn more | How to book | Book the Event Hall (Learn more goes first)
    bookBtn.parentNode.insertBefore(learnBtn, bookBtn.parentNode.classList.contains('ev-btns') ? bookBtn.parentNode.firstElementChild : bookBtn);

    if (photo) {
      photo.onclick = function () {
        openPopup(name);
      };
    }
  }

  /* room cards */
  document.querySelectorAll('.rc').forEach(function (card) {
    var btn = card.querySelector('[data-unit]');

    if (btn) {
      addLearnMore(card, btn.getAttribute('data-unit'));
    }
  });

  /* dining & leisure cards (index.html: data-facility="Restaurant") */
  document.querySelectorAll('[data-facility]').forEach(function (card) {
    var name = card.getAttribute('data-facility');
    var photo = card.querySelector('img');
    var body = card.querySelector('div');
    var btn = document.createElement('button');

    btn.type = 'button';
    btn.className = 'learn';
    btn.textContent = 'Learn more';
    btn.onclick = function () {
      openPopup(name);
    };
    body.appendChild(btn);
    if (photo) {
      photo.onclick = function () {
        openPopup(name);
      };
    }
  });

  /* event hall card */
  var eventCard = document.querySelector('.ev');

  if (eventCard) {
    addLearnMore(eventCard, 'Event Hall');
  }

})();
