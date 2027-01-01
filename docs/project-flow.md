# Kriv project flow

## From brief to delivery

1. The client creates a draft, writes the delivery brief, and sets one fixed price. They add private source footage in Files, then publish the job. The opening shows the brief and price to editors.
2. The client can browse editor profiles and invite an editor to a published job. An editor can browse openings and apply at the stated price. Either action starts a private conversation. An invitation or application generates an in-app alert for the recipient.
3. The receiving party accepts. The first accepted match assigns one editor and closes the opening. Both parties receive an alert. The client can now complete test checkout.
4. Once checkout records the hold, the assigned editor can download the source footage and work in their editing software.
5. The editor uploads the clean MP4. Kriv's browser interface makes a separate low-resolution review with a burned-in watermark. The project conversation links to the review player and versioned feedback.
6. If the client requests changes, the hold continues. The editor can send another version through the same conversation. If the client approves the latest version, Kriv checks the clean final, records the simulated payout, and unlocks that exact file.

## Rules and decisions

- The posted price is the amount both sides accept. Editor profile rates are informational. Bids, counteroffers, and price changes after posting are open product decisions.
- Source files are private. Other applicants can see the public job brief and price. The matched editor can access the files after funding.
- The review export has a maximum short edge of 480 pixels and a maximum long edge of 854 pixels. A compatible browser encodes it locally. The client receives access to the separate review file during review and to the clean final after approval.
- The checkout and payout are simulated. The real-payment provider, payout operations, cancellation, refund, and dispute policies need their own acceptance criteria before real money is enabled.

## Release checks

- Confirm both matching paths. Test two simultaneous acceptances and confirm they cannot assign two editors.
- Verify job listings, private conversations, and alerts from separate client and editor sessions. Check that an unrelated account cannot see private conversations or files.
- Confirm an editor is denied the source before checkout, and the client is denied the clean final before approval.
- Check the generated review's dimensions, burned-in mark, and playback. Submit a revision and confirm checkout stays held. Approve the latest version and verify the exact final is available.
- Verify real storage from the deployed site independently of the sample footage path.
