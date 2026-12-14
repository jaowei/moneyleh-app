export const EditableTransactionsTableHeader = () => {
	return (
		<thead>
			<tr>
				<th className="w-24 xl:w-32">Transaction Date</th>
				<th className="min-w-[240px] xl:min-w-[400px]">Description</th>
				<th className="w-16 text-center">Currency</th>
				<th className="w-24 xl:w-28 text-right">Amount</th>
				<th className="min-w-[140px] xl:min-w-[200px]">Tags</th>
				<th className="w-20 xl:w-24 text-center">Split Transaction</th>
				<th className="w-24 text-center">Actions</th>
			</tr>
		</thead>
	);
};
