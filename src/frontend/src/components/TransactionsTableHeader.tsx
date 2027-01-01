export const EditableTransactionsTableHeader = () => {
	return (
		<thead>
			<tr>
				<th className="w-24">Transaction Date</th>
				<th className="min-w-[200px]">Description</th>
				<th className="hidden w-16 text-center xl:table-cell">Currency</th>
				<th className="w-24 text-right">Amount</th>
				<th className="min-w-[110px]">Statement</th>
				<th className="min-w-[120px]">Tags</th>
				<th className="w-16 text-center">Split</th>
				<th className="w-24 text-center sticky right-0 z-10 bg-base-100">
					Actions
				</th>
			</tr>
		</thead>
	);
};
