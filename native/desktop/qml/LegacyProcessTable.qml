import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import "qrc:/guihtop/legacy-processes.js" as Processes

Item {
    id: table
    required property var processes
    required property var sort
    signal columnPicked(string column)
    readonly property var rows: Processes.sortProcesses(processes ?? [], sort)
    readonly property var columns: [
        { name: "PID", numeric: true }, { name: "USER", numeric: false },
        { name: "CPU%", numeric: true }, { name: "MEM%", numeric: true },
        { name: "RSS", numeric: true }, { name: "STATE", numeric: false },
        { name: "TIME", numeric: true }, { name: "COMMAND", numeric: false }
    ]
    readonly property var headers: columns.map(column => column.name
        + (sort.col === column.name ? (sort.asc ? " ▲" : " ▼") : ""))
    readonly property var cells: rows.map(Processes.processCells)
    readonly property var columnWidths: {
        const widths = headers.map(name => headerFont.advanceWidth(name))
        for (const row of cells) {
            for (let column = 0; column < widths.length; column++) {
                const width = bodyFont.advanceWidth(String(row[column]))
                    + (columns[column].name === "STATE" ? 12 : 0)
                widths[column] = Math.max(widths[column], Math.min(200, width))
            }
        }
        return widths.map(width => width + 20)
    }
    readonly property real naturalWidth: columnWidths.reduce((total, width) => total + width, 0)

    implicitHeight: rows.length ? 25 + rows.length * 26 : empty.implicitHeight

    FontMetrics {
        id: headerFont
        font.pixelSize: 10
        font.weight: Font.DemiBold
        font.letterSpacing: 0.5
    }
    FontMetrics { id: bodyFont; font.pixelSize: 11 }

    component Cell: Label {
        required property var column
        required property int index
        width: tableView.contentWidth * table.columnWidths[index] / table.naturalWidth
        height: parent.height
        leftPadding: 10
        rightPadding: 10
        color: "#80ffffff"
        font.pixelSize: 11
        horizontalAlignment: column.numeric ? Text.AlignRight : Text.AlignLeft
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
        textFormat: Text.PlainText
    }

    Label {
        id: empty
        visible: !table.rows.length
        text: "No processes running"
        topPadding: 12
        bottomPadding: 12
        font.pixelSize: 12
        color: "#40ffffff"
    }

    Flickable {
        id: tableView
        anchors.fill: parent
        visible: !!table.rows.length
        contentWidth: Math.max(width, table.naturalWidth)
        contentHeight: table.implicitHeight
        flickableDirection: Flickable.AutoFlickIfNeeded
        boundsBehavior: Flickable.StopAtBounds
        clip: true

        Rectangle {
            width: tableView.contentWidth
            height: 25
            color: "transparent"
            Row {
                anchors.fill: parent
                Repeater {
                    model: table.columns
                    Cell {
                        required property var modelData
                        readonly property bool sorted: table.sort.col === column.name
                        column: modelData
                        text: table.headers[index]
                        color: sorted ? "#ff9500" : hover.hovered ? "#ebffffff" : "#40ffffff"
                        font: headerFont.font
                        HoverHandler { id: hover }
                        TapHandler {
                            enabled: Processes.canSort(parent.column.name)
                            onTapped: table.columnPicked(parent.column.name)
                        }
                    }
                }
            }
            Rectangle {
                anchors.bottom: parent.bottom
                width: parent.width
                height: 1
                color: "#0fffffff"
            }
        }

        ListView {
            y: 25
            width: tableView.contentWidth
            height: table.rows.length * 26
            interactive: false
            model: table.rows.length
            delegate: Rectangle {
                id: processRow
                required property int index
                readonly property var process: table.rows[index]
                readonly property var cells: table.cells[index] ?? []
                width: ListView.view.width
                height: 26
                color: index % 2 ? "#04ffffff" : "transparent"
                HoverHandler { id: rowHover }

                Row {
                    anchors.fill: parent
                    Repeater {
                        model: table.columns
                        Cell {
                            required property var modelData
                            readonly property string value: String(processRow.cells[index] ?? "")
                            column: modelData
                            text: column.name === "STATE" ? "" : value
                            color: rowHover.hovered ? "#ebffffff" : "#80ffffff"
                            HoverHandler { id: cellHover; enabled: parent.column.name === "COMMAND" }
                            Loader {
                                anchors.fill: parent
                                active: cellHover.hovered && !!processRow.process?.command
                                sourceComponent: ToolTip {
                                    visible: true
                                    delay: 700
                                    contentItem: Label {
                                        text: processRow.process?.command ?? ""
                                        textFormat: Text.PlainText
                                        color: "#161616"
                                        width: Math.min(implicitWidth, table.width)
                                        wrapMode: Text.WrapAnywhere
                                    }
                                }
                            }

                            Rectangle {
                                visible: parent.column.name === "STATE"
                                anchors.left: parent.left
                                anchors.leftMargin: 10
                                anchors.verticalCenter: parent.verticalCenter
                                width: Math.max(18, stateText.implicitWidth + 12)
                                height: 15
                                radius: 3
                                color: Qt.alpha(stateText.color, 0.13)
                                border.color: Qt.alpha(stateText.color, 0.27)
                                Label {
                                    id: stateText
                                    anchors.centerIn: parent
                                    text: parent.parent.value
                                    textFormat: Text.PlainText
                                    color: ({ R: "#00d4aa", D: "#f5a623", Z: "#ff4757", T: "#7ec8e3" })[text] ?? "#94a3b8"
                                    font.family: Theme.mono
                                    font.pixelSize: 10
                                    font.bold: true
                                }
                            }
                        }
                    }
                }
            }
        }
        ScrollBar.horizontal: ScrollBar {}
        ScrollBar.vertical: ScrollBar {}
    }
}
