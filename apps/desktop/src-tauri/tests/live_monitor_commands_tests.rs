use app_lib::database::contract::get_command_contract;

#[test]
fn contract_includes_live_monitor_commands() {
    let contract = get_command_contract();
    let names: Vec<&str> = contract.iter().map(|command| command.name).collect();

    assert!(
        names.contains(&"start_live_monitor"),
        "contract is missing start_live_monitor"
    );
    assert!(
        names.contains(&"stop_live_monitor"),
        "contract is missing stop_live_monitor"
    );
}
