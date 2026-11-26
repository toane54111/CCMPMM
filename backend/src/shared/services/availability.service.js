const mongoose = require('mongoose');
const { BookTitle, LoanItem, DigitalDocument } = require('../../models');

function formatShelfLocation(loc) {
  if (!loc) return '';
  const parts = [];
  if (loc.floor !== undefined && loc.floor !== null) parts.push(`Tầng ${loc.floor}`);
  if (loc.zone) parts.push(loc.zone);
  if (loc.rack) parts.push(loc.rack);
  if (loc.shelf) parts.push(loc.shelf);
  return parts.join(' - ');
}

/**
 * Return real-time physical & linked digital availability summaries for BookTitle IDs.
 */
async function getBookAvailabilitySummary(bookTitleIds = []) {
  const ids = (Array.isArray(bookTitleIds) ? bookTitleIds : [bookTitleIds])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(String(id)));

  if (ids.length === 0) {
    return [];
  }

  const [books, earliestLoans, linkedDocs] = await Promise.all([
    BookTitle.find({ _id: { $in: ids } })
      .select('_id totalCopies availableCopies defaultShelfLocation')
      .lean(),
    LoanItem.aggregate([
      {
        $match: {
          bookTitleId: { $in: ids },
          status: { $in: ['BORROWED', 'OVERDUE'] },
        },
      },
      {
        $group: {
          _id: '$bookTitleId',
          earliestReturnDate: { $min: '$dueDate' },
        },
      },
    ]),
    DigitalDocument.find({ linkedBookTitleId: { $in: ids } })
      .select('_id linkedBookTitleId title accessLevel ingestionStatus')
      .lean(),
  ]);

  const bookMap = new Map(books.map((b) => [String(b._id), b]));
  const loanMap = new Map(earliestLoans.map((l) => [String(l._id), l.earliestReturnDate]));
  const docMap = new Map(linkedDocs.map((d) => [String(d.linkedBookTitleId), d]));

  return ids.map((oid) => {
    const key = String(oid);
    const book = bookMap.get(key);
    const linkedDoc = docMap.get(key) || null;

    return {
      bookTitleId: oid,
      totalCopies: book ? book.totalCopies : 0,
      availableCopies: book ? book.availableCopies : 0,
      shelfLocationLabel: book ? formatShelfLocation(book.defaultShelfLocation) : '',
      earliestReturnDate:
        book && book.availableCopies === 0 ? loanMap.get(key) || null : loanMap.get(key) || null,
      linkedDigitalDocId: linkedDoc ? linkedDoc._id : null,
    };
  });
}

async function getBookAvailabilityMap(bookTitleIds = []) {
  const list = await getBookAvailabilitySummary(bookTitleIds);
  const map = new Map();
  for (const item of list) {
    map.set(String(item.bookTitleId), item);
  }
  return map;
}

module.exports = {
  getBookAvailabilitySummary,
  getBookAvailabilityMap,
  formatShelfLocation,
};
